//! Workflow features: signing, gitflow, bisect, hooks, clean/ignore, templates/snippets, notes, patches.
//! Everything shells out to the system `git`. User-supplied refs/paths are validated and paths go after `--`.

use crate::cli::{git, run, Res};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

// ---------- helpers ----------

fn no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

/// Runs git and returns (stdout, stderr, exit code) without merging streams or trimming.
fn raw(path: &str, args: &[&str], stdin: Option<&str>) -> Res<(String, String, i32)> {
    use std::io::Write;
    let mut cmd = Command::new("git");
    cmd.args(args)
        .current_dir(path)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        .env("GIT_PAGER", "cat")
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    no_window(&mut cmd);
    let mut child = cmd.spawn().map_err(|x| {
        if x.kind() == std::io::ErrorKind::NotFound { "Git is not installed or not on PATH.".to_string() } else { x.to_string() }
    })?;
    if let Some(s) = stdin {
        if let Some(mut si) = child.stdin.take() {
            let _ = si.write_all(s.as_bytes());
        }
    }
    let out = child.wait_with_output().map_err(|x| x.to_string())?;
    Ok((
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
        out.status.code().unwrap_or(-1),
    ))
}

/// stdout only, trimmed; empty string on failure.
fn quiet(path: &str, args: &[&str]) -> String {
    raw(path, args, None).ok().filter(|r| r.2 == 0).map(|r| r.0.trim().to_string()).unwrap_or_default()
}

fn valid_ref(name: &str) -> Res<()> {
    let bad = |c: char| c.is_control() || " ~^:?*[\\".contains(c);
    if name.is_empty() || name.starts_with('-') || name.contains("..") || name.contains("@{") || name.chars().any(bad) {
        return Err(format!("Invalid name: {name}"));
    }
    Ok(())
}

/// A repo-relative path: no absolute paths, no `..`, no NUL, no leading `-`.
fn valid_rel(p: &str) -> Res<()> {
    let pp = Path::new(p);
    if p.is_empty() || p.contains('\0') || p.starts_with('-') || pp.is_absolute() || pp.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err(format!("Invalid path: {p}"));
    }
    Ok(())
}

fn valid_value(v: &str) -> Res<()> {
    if v.starts_with('-') || v.contains('\n') || v.contains('\r') || v.contains('\0') {
        return Err(format!("Invalid value: {v}"));
    }
    Ok(())
}

fn abs(path: &str, p: String) -> PathBuf {
    let pb = PathBuf::from(&p);
    if pb.is_absolute() { pb } else { Path::new(path).join(pb) }
}

fn git_path(path: &str, what: &str) -> PathBuf {
    abs(path, quiet(path, &["rev-parse", "--git-path", what]))
}

// ---------- 1. signing ----------

#[derive(Serialize, Deserialize, Default, Debug)]
pub struct Signing {
    pub format: String,
    pub key: String,
    pub gpgsign: bool,
    pub program: String,
}

fn scope_flag(scope: &str) -> Res<Option<&'static str>> {
    match scope {
        "global" => Ok(Some("--global")),
        "local" => Ok(Some("--local")),
        "effective" => Ok(None),
        _ => Err("Invalid scope".into()),
    }
}

fn cfg_get(path: &str, scope: Option<&str>, key: &str) -> String {
    let mut a = vec!["config"];
    if let Some(s) = scope {
        a.push(s);
    }
    a.extend(["--get", key]);
    quiet(path, &a)
}

#[tauri::command(async)]
pub fn signing_get(path: String, scope: String) -> Res<Signing> {
    let sc = scope_flag(&scope)?;
    let key = |k: &str| cfg_get(&path, sc, k);
    let program = if key("gpg.format") == "ssh" { key("gpg.ssh.program") } else { key("gpg.program") };
    Ok(Signing { format: key("gpg.format"), key: key("user.signingkey"), gpgsign: key("commit.gpgsign") == "true", program })
}

fn cfg_set(path: &str, scope: &str, key: &str, val: &str) -> Res<()> {
    if val.is_empty() {
        let _ = raw(path, &["config", scope, "--unset", key], None)?; // exit 5 = was not set
        return Ok(());
    }
    valid_value(val)?;
    let (_, err, code) = raw(path, &["config", scope, key, val], None)?;
    if code != 0 { Err(err.trim().to_string()) } else { Ok(()) }
}

#[tauri::command(async)]
pub fn signing_set(path: String, scope: String, cfg: Signing) -> Res<()> {
    let sc = scope_flag(&scope)?.ok_or("Choose global or local")?;
    if !matches!(cfg.format.as_str(), "" | "openpgp" | "ssh" | "x509") {
        return Err("gpg.format must be openpgp, ssh or x509".into());
    }
    cfg_set(&path, sc, "gpg.format", &cfg.format)?;
    cfg_set(&path, sc, "user.signingkey", cfg.key.trim())?;
    cfg_set(&path, sc, "commit.gpgsign", if cfg.gpgsign { "true" } else { "" })?;
    let prog_key = if cfg.format == "ssh" { "gpg.ssh.program" } else { "gpg.program" };
    cfg_set(&path, sc, prog_key, cfg.program.trim())
}

/// Commit through real git so signing and hooks apply. sign: Some(true) forces -S, Some(false) forces --no-gpg-sign.
#[tauri::command(async)]
pub fn commit_ext(path: String, message: String, sign: Option<bool>, no_verify: bool, amend: bool) -> Res<String> {
    let mut args: Vec<String> = vec!["commit".into()];
    match sign {
        Some(true) => args.push("-S".into()),
        Some(false) => args.push("--no-gpg-sign".into()),
        None => {}
    }
    if no_verify {
        args.push("--no-verify".into());
    }
    let mut stdin = None;
    if amend {
        args.push("--amend".into());
    }
    if message.trim().is_empty() {
        if !amend {
            return Err("Empty commit message".into());
        }
        args.push("--no-edit".into());
    } else {
        args.extend(["-F".into(), "-".into()]);
        stdin = Some(message);
    }
    run(&path, args, stdin, vec![])?;
    git(&path, &["rev-parse", "HEAD"])
}

#[derive(Serialize)]
pub struct Signature {
    /// git %G? letter: G good, B bad, U good/untrusted, X/Y expired, R revoked, E cannot check, N none
    pub status: String,
    pub signer: String,
    pub key: String,
}

#[tauri::command(async)]
pub fn commit_signature(path: String, sha: String) -> Res<Signature> {
    valid_ref(&sha)?;
    let (out, _, _) = raw(&path, &["log", "-1", "--format=%G?%x1f%GS%x1f%GK", &sha, "--"], None)?;
    let mut it = out.trim_end_matches('\n').split('\x1f');
    let status = it.next().unwrap_or("N").trim().to_string();
    Ok(Signature { status: if status.is_empty() { "N".into() } else { status }, signer: it.next().unwrap_or("").to_string(), key: it.next().unwrap_or("").to_string() })
}

// ---------- 2. gitflow ----------

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct FlowCfg {
    pub initialized: bool,
    pub main: String,
    pub develop: String,
    pub feature: String,
    pub release: String,
    pub hotfix: String,
    pub version_tag: String,
}

#[tauri::command(async)]
pub fn flow_config(path: String) -> Res<FlowCfg> {
    let g = |k: &str, d: &str| {
        let v = cfg_get(&path, None, k);
        if v.is_empty() { d.to_string() } else { v }
    };
    let has = |b: &str| raw(&path, &["rev-parse", "--verify", "-q", &format!("refs/heads/{b}")], None).map(|r| r.2 == 0).unwrap_or(false);
    let main_default = if !has("main") && has("master") { "master" } else { "main" };
    Ok(FlowCfg {
        initialized: !cfg_get(&path, None, "gitflow.branch.develop").is_empty(),
        main: g("gitflow.branch.master", main_default),
        develop: g("gitflow.branch.develop", "develop"),
        feature: g("gitflow.prefix.feature", "feature/"),
        release: g("gitflow.prefix.release", "release/"),
        hotfix: g("gitflow.prefix.hotfix", "hotfix/"),
        version_tag: g("gitflow.prefix.versiontag", ""),
    })
}

fn valid_prefix(p: &str, required: bool) -> Res<()> {
    if required && p.is_empty() {
        return Err("Branch prefix cannot be empty".into());
    }
    if p.starts_with('-') || p.contains("..") || !p.chars().all(|c| c.is_ascii_alphanumeric() || "/_.-".contains(c)) {
        return Err(format!("Invalid prefix: {p}"));
    }
    Ok(())
}

#[tauri::command(async)]
pub fn flow_init(path: String, cfg: FlowCfg) -> Res<String> {
    valid_ref(&cfg.main)?;
    valid_ref(&cfg.develop)?;
    if cfg.main == cfg.develop {
        return Err("Production and development branches must differ".into());
    }
    valid_prefix(&cfg.feature, true)?;
    valid_prefix(&cfg.release, true)?;
    valid_prefix(&cfg.hotfix, true)?;
    valid_prefix(&cfg.version_tag, false)?;
    let main_ref = format!("refs/heads/{}", cfg.main);
    if raw(&path, &["rev-parse", "--verify", "-q", &main_ref], None)?.2 != 0 {
        return Err(format!("Branch '{}' does not exist yet (make an initial commit first)", cfg.main));
    }
    let dev_ref = format!("refs/heads/{}", cfg.develop);
    if raw(&path, &["rev-parse", "--verify", "-q", &dev_ref], None)?.2 != 0 {
        git(&path, &["branch", &cfg.develop, &cfg.main])?;
    }
    for (k, v) in [
        ("gitflow.branch.master", &cfg.main), ("gitflow.branch.develop", &cfg.develop),
        ("gitflow.prefix.feature", &cfg.feature), ("gitflow.prefix.release", &cfg.release),
        ("gitflow.prefix.hotfix", &cfg.hotfix), ("gitflow.prefix.versiontag", &cfg.version_tag),
    ] {
        let (_, err, code) = raw(&path, &["config", "--local", k, v], None)?;
        if code != 0 {
            return Err(err);
        }
    }
    Ok(format!("Gitflow initialised ({} / {})", cfg.main, cfg.develop))
}

fn flow_prefix<'a>(c: &'a FlowCfg, kind: &str) -> Res<&'a str> {
    match kind {
        "feature" => Ok(&c.feature),
        "release" => Ok(&c.release),
        "hotfix" => Ok(&c.hotfix),
        _ => Err("Kind must be feature, release or hotfix".into()),
    }
}

fn flow_ready(path: &str) -> Res<FlowCfg> {
    let c = flow_config(path.to_string())?;
    if !c.initialized {
        return Err("Gitflow is not initialised for this repository".into());
    }
    Ok(c)
}

#[tauri::command(async)]
pub fn flow_start(path: String, kind: String, name: String) -> Res<String> {
    let c = flow_ready(&path)?;
    valid_ref(&name)?;
    let branch = format!("{}{}", flow_prefix(&c, &kind)?, name);
    let base = if kind == "hotfix" { &c.main } else { &c.develop };
    git(&path, &["checkout", "-b", &branch, base])
}

#[tauri::command(async)]
pub fn flow_finish(path: String, kind: String, name: String, tag_message: Option<String>, keep: bool) -> Res<String> {
    let c = flow_ready(&path)?;
    valid_ref(&name)?;
    let branch = format!("{}{}", flow_prefix(&c, &kind)?, name);
    if raw(&path, &["rev-parse", "--verify", "-q", &format!("refs/heads/{branch}")], None)?.2 != 0 {
        return Err(format!("Branch {branch} does not exist"));
    }
    let mut log = String::new();
    let mut step = |out: Res<String>| -> Res<()> {
        let o = out?;
        if !o.is_empty() {
            log.push_str(&o);
            log.push('\n');
        }
        Ok(())
    };
    if kind == "feature" {
        step(git(&path, &["checkout", &c.develop]))?;
        step(git(&path, &["merge", "--no-ff", "--no-edit", &branch]))?;
    } else {
        step(git(&path, &["checkout", &c.main]))?;
        step(git(&path, &["merge", "--no-ff", "--no-edit", &branch]))?;
        let tag = format!("{}{}", c.version_tag, name);
        valid_ref(&tag)?;
        let msg = tag_message.filter(|m| !m.trim().is_empty()).unwrap_or_else(|| format!("{} {}", if kind == "release" { "Release" } else { "Hotfix" }, name));
        step(git(&path, &["tag", "-a", &tag, "-m", &msg]))?;
        step(git(&path, &["checkout", &c.develop]))?;
        step(git(&path, &["merge", "--no-ff", "--no-edit", &branch]))?;
    }
    if !keep {
        step(git(&path, &["branch", "-d", &branch]))?;
    }
    Ok(log.trim_end().to_string())
}

#[tauri::command(async)]
pub fn flow_branches(path: String, kind: String) -> Res<Vec<String>> {
    let c = flow_config(path.clone())?;
    let prefix = flow_prefix(&c, &kind)?.to_string();
    let out = quiet(&path, &["for-each-ref", "--format=%(refname:short)", &format!("refs/heads/{prefix}")]);
    Ok(out.lines().filter_map(|l| l.strip_prefix(&prefix)).map(String::from).collect())
}

// ---------- 3. bisect ----------

#[derive(Serialize, Default)]
pub struct BisectState {
    pub active: bool,
    pub current: Option<String>,
    pub subject: Option<String>,
    /// candidate commits still in range
    pub left: Option<usize>,
    /// roughly how many tests remain
    pub steps: Option<usize>,
    pub found: Option<String>,
    pub good: Vec<String>,
    pub bad: Option<String>,
    pub log: Vec<String>,
    pub output: String,
}

fn bisect_state(path: &str, output: String) -> Res<BisectState> {
    let gd = git_path(path, "BISECT_LOG");
    let mut st = BisectState { output, ..Default::default() };
    if !gd.exists() {
        return Ok(st);
    }
    st.active = true;
    let head = quiet(path, &["rev-parse", "HEAD"]);
    if !head.is_empty() {
        st.subject = Some(quiet(path, &["log", "-1", "--format=%s", "HEAD"]));
        st.current = Some(head);
    }
    let bad = quiet(path, &["rev-parse", "-q", "--verify", "refs/bisect/bad"]);
    let goods: Vec<String> = quiet(path, &["for-each-ref", "--format=%(objectname)", "refs/bisect/good-*"]).lines().map(String::from).collect();
    st.log = std::fs::read_to_string(&gd).unwrap_or_default().lines().filter(|l| l.starts_with("git bisect")).map(String::from).collect();
    if !bad.is_empty() && !goods.is_empty() {
        let mut cnt = vec!["rev-list", "--count", "refs/bisect/bad", "--not"];
        cnt.extend(goods.iter().map(|s| s.as_str()));
        let total: usize = quiet(path, &cnt).parse().unwrap_or(0);
        // total includes the bad commit itself; when only it remains the culprit is found
        st.left = Some(total.saturating_sub(1));
        if total == 1 {
            st.steps = Some(0);
            st.found = Some(bad.clone());
        }
        let mut args = vec!["rev-list", "--bisect-vars", "refs/bisect/bad", "--not"];
        args.extend(goods.iter().map(|s| s.as_str()));
        for l in quiet(path, &args).lines() {
            if let Some((k, v)) = l.split_once('=') {
                let v = v.trim_matches('\'');
                match k {
                    "bisect_steps" => st.steps = v.parse().ok(),
                    _ => {}
                }
            }
        }
    }
    st.bad = if bad.is_empty() { None } else { Some(bad) };
    st.good = goods;
    Ok(st)
}

#[tauri::command(async)]
pub fn bisect_status(path: String) -> Res<BisectState> {
    bisect_state(&path, String::new())
}

#[tauri::command(async)]
pub fn bisect_start(path: String, bad: Option<String>, good: Vec<String>) -> Res<BisectState> {
    let mut args: Vec<String> = vec!["bisect".into(), "start".into()];
    if let Some(b) = bad.filter(|b| !b.is_empty()) {
        valid_ref(&b)?;
        args.push(b);
    } else if !good.is_empty() {
        args.push("HEAD".into());
    }
    for g in &good {
        valid_ref(g)?;
        args.push(g.clone());
    }
    args.push("--".into());
    let out = run(&path, args, None, vec![])?;
    bisect_state(&path, out)
}

#[tauri::command(async)]
pub fn bisect_mark(path: String, mark: String) -> Res<BisectState> {
    if !matches!(mark.as_str(), "good" | "bad" | "skip") {
        return Err("Mark must be good, bad or skip".into());
    }
    let out = git(&path, &["bisect", &mark])?;
    bisect_state(&path, out)
}

#[tauri::command(async)]
pub fn bisect_reset(path: String) -> Res<BisectState> {
    let out = git(&path, &["bisect", "reset"])?;
    bisect_state(&path, out)
}

// ---------- 4. hooks ----------

const HOOKS: &[&str] = &[
    "applypatch-msg", "pre-applypatch", "post-applypatch", "pre-commit", "pre-merge-commit", "prepare-commit-msg", "commit-msg",
    "post-commit", "pre-rebase", "post-checkout", "post-merge", "pre-push", "pre-receive", "update", "post-receive",
    "post-update", "reference-transaction", "push-to-checkout", "pre-auto-gc", "post-rewrite", "fsmonitor-watchman",
];

fn hook_name(name: &str) -> Res<()> {
    if HOOKS.contains(&name) { Ok(()) } else { Err(format!("Unknown hook: {name}")) }
}

#[derive(Serialize)]
pub struct Hook {
    pub name: String,
    /// enabled | disabled | sample | none
    pub state: String,
}

#[tauri::command(async)]
pub fn hooks_list(path: String) -> Res<Vec<Hook>> {
    let dir = git_path(&path, "hooks");
    Ok(HOOKS
        .iter()
        .map(|n| {
            let state = if dir.join(n).is_file() { "enabled" } else if dir.join(format!("{n}.disabled")).is_file() { "disabled" } else if dir.join(format!("{n}.sample")).is_file() { "sample" } else { "none" };
            Hook { name: n.to_string(), state: state.into() }
        })
        .collect())
}

#[tauri::command(async)]
pub fn hook_read(path: String, name: String) -> Res<String> {
    hook_name(&name)?;
    let dir = git_path(&path, "hooks");
    for f in [name.clone(), format!("{name}.disabled"), format!("{name}.sample")] {
        if let Ok(t) = std::fs::read_to_string(dir.join(f)) {
            return Ok(t);
        }
    }
    Ok(String::new())
}

fn make_exec(p: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o755));
    }
    #[cfg(not(unix))]
    let _ = p;
}

#[tauri::command(async)]
pub fn hook_write(path: String, name: String, content: String) -> Res<()> {
    hook_name(&name)?;
    let dir = git_path(&path, "hooks");
    std::fs::create_dir_all(&dir).map_err(|x| x.to_string())?;
    let disabled = dir.join(format!("{name}.disabled"));
    let target = if !dir.join(&name).exists() && disabled.exists() { disabled } else { dir.join(&name) };
    std::fs::write(&target, content.replace("\r\n", "\n")).map_err(|x| x.to_string())?;
    make_exec(&target);
    Ok(())
}

#[tauri::command(async)]
pub fn hook_set_enabled(path: String, name: String, enabled: bool) -> Res<()> {
    hook_name(&name)?;
    let dir = git_path(&path, "hooks");
    let (on, off, sample) = (dir.join(&name), dir.join(format!("{name}.disabled")), dir.join(format!("{name}.sample")));
    if enabled {
        if on.exists() {
            return Ok(());
        }
        if off.exists() {
            std::fs::rename(&off, &on).map_err(|x| x.to_string())?;
        } else if sample.exists() {
            std::fs::copy(&sample, &on).map_err(|x| x.to_string())?;
        } else {
            return Err("Hook has no script yet; write one first".into());
        }
        make_exec(&on);
    } else if on.exists() {
        let _ = std::fs::remove_file(&off);
        std::fs::rename(&on, &off).map_err(|x| x.to_string())?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn hook_delete(path: String, name: String) -> Res<()> {
    hook_name(&name)?;
    let dir = git_path(&path, "hooks");
    let _ = std::fs::remove_file(dir.join(&name));
    let _ = std::fs::remove_file(dir.join(format!("{name}.disabled")));
    Ok(())
}

// ---------- 5. clean + gitignore ----------

/// Untracked paths a `git clean -fd` would remove (directories end with `/`). Dry run only.
#[tauri::command(async)]
pub fn clean_preview(path: String, include_ignored: bool) -> Res<Vec<String>> {
    let mut args = vec!["ls-files", "-o", "-z", "--directory"];
    if !include_ignored {
        args.push("--exclude-standard");
    }
    let (out, err, code) = raw(&path, &args, None)?;
    if code != 0 {
        return Err(err.trim().to_string());
    }
    Ok(out.split('\0').filter(|s| !s.is_empty()).map(String::from).collect())
}

#[tauri::command(async)]
pub fn clean_run(path: String, files: Vec<String>, include_ignored: bool) -> Res<String> {
    if files.is_empty() {
        return Err("Nothing selected".into());
    }
    for f in &files {
        valid_rel(f)?;
    }
    let mut args: Vec<&str> = vec!["--literal-pathspecs", "clean", "-f", "-d"];
    if include_ignored {
        args.push("-x");
    }
    args.push("--");
    args.extend(files.iter().map(|s| s.as_str()));
    git(&path, &args)
}

fn ignore_file(path: &str, local: bool) -> PathBuf {
    if local { git_path(path, "info/exclude") } else { Path::new(path).join(".gitignore") }
}

#[tauri::command(async)]
pub fn gitignore_read(path: String, local: bool) -> Res<String> {
    Ok(std::fs::read_to_string(ignore_file(&path, local)).unwrap_or_default())
}

#[tauri::command(async)]
pub fn gitignore_write(path: String, local: bool, content: String) -> Res<()> {
    let f = ignore_file(&path, local);
    if let Some(d) = f.parent() {
        std::fs::create_dir_all(d).map_err(|x| x.to_string())?;
    }
    std::fs::write(f, content).map_err(|x| x.to_string())
}

/// Appends a pattern (skipping duplicates). `untrack` also runs `git rm --cached` on that file.
#[tauri::command(async)]
pub fn gitignore_add(path: String, pattern: String, local: bool, untrack: Option<String>) -> Res<String> {
    let pat = pattern.trim();
    if pat.is_empty() || pat.contains('\n') || pat.contains('\r') {
        return Err("Invalid pattern".into());
    }
    let f = ignore_file(&path, local);
    let mut text = std::fs::read_to_string(&f).unwrap_or_default();
    if !text.lines().any(|l| l.trim() == pat) {
        if !text.is_empty() && !text.ends_with('\n') {
            text.push('\n');
        }
        text.push_str(pat);
        text.push('\n');
        if let Some(d) = f.parent() {
            std::fs::create_dir_all(d).map_err(|x| x.to_string())?;
        }
        std::fs::write(&f, text).map_err(|x| x.to_string())?;
    }
    if let Some(file) = untrack {
        valid_rel(&file)?;
        let _ = raw(&path, &["--literal-pathspecs", "rm", "--cached", "-r", "-q", "--ignore-unmatch", "--", &file], None);
    }
    Ok(format!("Ignored {pat}"))
}

// ---------- 6. templates + snippets (app data dir) ----------

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Item {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub body: String,
}

fn store_file(dir: &Path, kind: &str) -> Res<PathBuf> {
    if !matches!(kind, "snippets" | "templates") {
        return Err("Unknown store".into());
    }
    Ok(dir.join(format!("{kind}.json")))
}

pub fn items_load(dir: &Path, kind: &str) -> Res<Vec<Item>> {
    let f = store_file(dir, kind)?;
    match std::fs::read_to_string(&f) {
        Ok(t) => serde_json::from_str(&t).map_err(|x| x.to_string()),
        Err(_) => Ok(vec![]),
    }
}

pub fn items_put(dir: &Path, kind: &str, mut item: Item) -> Res<Vec<Item>> {
    if item.name.trim().is_empty() {
        return Err("Name is required".into());
    }
    let f = store_file(dir, kind)?;
    let mut all = items_load(dir, kind)?;
    if item.id.is_empty() {
        item.id = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos().to_string()).unwrap_or_default();
    }
    match all.iter_mut().find(|i| i.id == item.id) {
        Some(x) => *x = item,
        None => all.push(item),
    }
    std::fs::create_dir_all(dir).map_err(|x| x.to_string())?;
    std::fs::write(f, serde_json::to_string_pretty(&all).map_err(|x| x.to_string())?).map_err(|x| x.to_string())?;
    Ok(all)
}

pub fn items_remove(dir: &Path, kind: &str, id: &str) -> Res<Vec<Item>> {
    let f = store_file(dir, kind)?;
    let mut all = items_load(dir, kind)?;
    all.retain(|i| i.id != id);
    std::fs::write(f, serde_json::to_string_pretty(&all).map_err(|x| x.to_string())?).map_err(|x| x.to_string())?;
    Ok(all)
}

fn data_dir(app: &tauri::AppHandle) -> Res<PathBuf> {
    use tauri::Manager;
    app.path().app_data_dir().map_err(|x| x.to_string())
}

#[tauri::command(async)]
pub fn items_list(app: tauri::AppHandle, kind: String) -> Res<Vec<Item>> {
    items_load(&data_dir(&app)?, &kind)
}
#[tauri::command(async)]
pub fn items_save(app: tauri::AppHandle, kind: String, item: Item) -> Res<Vec<Item>> {
    items_put(&data_dir(&app)?, &kind, item)
}
#[tauri::command(async)]
pub fn items_delete(app: tauri::AppHandle, kind: String, id: String) -> Res<Vec<Item>> {
    items_remove(&data_dir(&app)?, &kind, &id)
}

/// Contents of the file named by `commit.template`, if any.
#[tauri::command(async)]
pub fn commit_template_get(path: String) -> Res<Option<String>> {
    let t = cfg_get(&path, None, "commit.template");
    if t.is_empty() {
        return Ok(None);
    }
    let p = if let Some(rest) = t.strip_prefix("~/") {
        let home = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap_or_default();
        PathBuf::from(home).join(rest)
    } else {
        abs(&path, t)
    };
    Ok(std::fs::read_to_string(p).ok())
}

// ---------- 7. notes + patches ----------

#[tauri::command(async)]
pub fn note_get(path: String, sha: String) -> Res<Option<String>> {
    valid_ref(&sha)?;
    let (out, _, code) = raw(&path, &["notes", "show", &sha], None)?;
    Ok(if code == 0 { Some(out.trim_end().to_string()) } else { None })
}

#[tauri::command(async)]
pub fn note_set(path: String, sha: String, text: String) -> Res<String> {
    valid_ref(&sha)?;
    if text.trim().is_empty() {
        return Err("Note is empty (use delete to remove it)".into());
    }
    run(&path, vec!["notes".into(), "add".into(), "-f".into(), "-F".into(), "-".into(), sha], Some(text), vec![])
}

#[tauri::command(async)]
pub fn note_delete(path: String, sha: String) -> Res<String> {
    valid_ref(&sha)?;
    git(&path, &["notes", "remove", &sha])
}

#[derive(Serialize)]
pub struct NoteEntry {
    pub sha: String,
    pub note: String,
}

#[tauri::command(async)]
pub fn notes_list(path: String) -> Res<Vec<NoteEntry>> {
    let out = quiet(&path, &["notes", "list"]);
    let mut v = vec![];
    for l in out.lines().take(200) {
        if let Some((_, target)) = l.split_once(' ') {
            let note = raw(&path, &["notes", "show", target], None).map(|r| r.0.trim_end().to_string()).unwrap_or_default();
            v.push(NoteEntry { sha: target.to_string(), note });
        }
    }
    Ok(v)
}

/// Patch text for one commit (format-patch, mailbox format) or for the staged changes.
#[tauri::command(async)]
pub fn patch_create(path: String, sha: Option<String>, staged: bool) -> Res<String> {
    let (out, err, code) = match (&sha, staged) {
        (Some(s), false) => {
            valid_ref(s)?;
            raw(&path, &["format-patch", "-1", "--stdout", "--binary", s], None)?
        }
        (None, true) => raw(&path, &["diff", "--cached", "--binary"], None)?,
        _ => return Err("Choose either a commit or the staged changes".into()),
    };
    if code != 0 {
        return Err(err.trim().to_string());
    }
    if out.trim().is_empty() {
        return Err("Nothing to put in a patch".into());
    }
    Ok(out)
}

#[tauri::command(async)]
pub fn patch_save(path: String, sha: Option<String>, staged: bool, dest: String) -> Res<String> {
    let text = patch_create(path, sha, staged)?;
    std::fs::write(&dest, text).map_err(|x| x.to_string())?;
    Ok(format!("Saved {dest}"))
}

/// mode: check (dry run), apply (working tree / index with --3way), am (create commits from a mailbox patch)
#[tauri::command(async)]
pub fn patch_apply(path: String, file: String, mode: String, three_way: bool) -> Res<String> {
    if file.starts_with('-') || file.contains('\0') {
        return Err("Invalid patch file".into());
    }
    match mode.as_str() {
        "check" => git(&path, &["apply", "--check", "--", &file]).map(|o| if o.is_empty() { "Patch applies cleanly".into() } else { o }),
        "apply" => {
            let mut a = vec!["apply"];
            if three_way {
                a.push("--3way");
            }
            a.extend(["--", &file]);
            git(&path, &a).map(|o| if o.is_empty() { "Patch applied".into() } else { o })
        }
        "am" => {
            let mut a = vec!["am"];
            if three_way {
                a.push("--3way");
            }
            a.push(&file);
            git(&path, &a)
        }
        _ => Err("Mode must be check, apply or am".into()),
    }
}

#[tauri::command(async)]
pub fn patch_apply_text(path: String, text: String, check_only: bool) -> Res<String> {
    let mut a = vec!["apply".to_string()];
    if check_only {
        a.push("--check".into());
    }
    a.push("-".into());
    run(&path, a, Some(text), vec![]).map(|o| if o.is_empty() { if check_only { "Patch applies cleanly".into() } else { "Patch applied".into() } } else { o })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn init(name: &str) -> (String, PathBuf) {
        let dir = std::env::temp_dir().join(format!("githydra-ft-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.to_string_lossy().to_string();
        git(&p, &["init", "-q", "-b", "main"]).unwrap();
        git(&p, &["config", "user.name", "T"]).unwrap();
        git(&p, &["config", "user.email", "t@t"]).unwrap();
        git(&p, &["config", "commit.gpgsign", "false"]).unwrap();
        (p, dir)
    }
    fn commit_file(p: &str, dir: &Path, f: &str, body: &str, msg: &str) {
        std::fs::write(dir.join(f), body).unwrap();
        git(p, &["add", "-A"]).unwrap();
        git(p, &["commit", "-q", "-m", msg]).unwrap();
    }
    fn cfg(c: &FlowCfg) -> FlowCfg {
        c.clone()
    }

    #[test]
    fn gitflow_feature_and_release() {
        let (p, dir) = init("flow");
        commit_file(&p, &dir, "a.txt", "1\n", "init");
        assert!(!flow_config(p.clone()).unwrap().initialized);
        let c = flow_config(p.clone()).unwrap();
        flow_init(p.clone(), cfg(&c)).unwrap();
        assert!(flow_config(p.clone()).unwrap().initialized);
        assert!(flow_start(p.clone(), "feature".into(), "x y".into()).is_err());
        assert!(flow_start(p.clone(), "bogus".into(), "x".into()).is_err());
        flow_start(p.clone(), "feature".into(), "login".into()).unwrap();
        assert_eq!(quiet(&p, &["branch", "--show-current"]), "feature/login");
        assert_eq!(flow_branches(p.clone(), "feature".into()).unwrap(), vec!["login"]);
        commit_file(&p, &dir, "f.txt", "f\n", "feat");
        flow_finish(p.clone(), "feature".into(), "login".into(), None, false).unwrap();
        assert_eq!(quiet(&p, &["branch", "--show-current"]), "develop");
        assert!(flow_branches(p.clone(), "feature".into()).unwrap().is_empty());
        assert!(dir.join("f.txt").exists());

        flow_start(p.clone(), "release".into(), "1.0".into()).unwrap();
        commit_file(&p, &dir, "v.txt", "v\n", "bump");
        flow_finish(p.clone(), "release".into(), "1.0".into(), Some("Version 1".into()), false).unwrap();
        assert_eq!(quiet(&p, &["branch", "--show-current"]), "develop");
        assert!(quiet(&p, &["tag"]).contains("1.0"));
        assert!(git(&p, &["show", "main:v.txt"]).is_ok(), "release merged into main");

        flow_start(p.clone(), "hotfix".into(), "1.0.1".into()).unwrap();
        assert_eq!(quiet(&p, &["branch", "--show-current"]), "hotfix/1.0.1");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bisect_finds_bad_commit() {
        let (p, dir) = init("bisect");
        for i in 0..6 {
            commit_file(&p, &dir, "n.txt", &format!("{}{i}\n", if i >= 3 { "bad" } else { "ok" }), &format!("c{i}"));
        }
        let first = quiet(&p, &["rev-list", "--max-parents=0", "HEAD"]);
        let st = bisect_start(p.clone(), None, vec![first]).unwrap();
        assert!(st.active && st.current.is_some() && st.steps.is_some(), "{:?}", st.output);
        let mut st = st;
        for _ in 0..6 {
            if st.found.is_some() {
                break;
            }
            let bad = std::fs::read_to_string(dir.join("n.txt")).unwrap().contains("bad");
            st = bisect_mark(p.clone(), if bad { "bad" } else { "good" }.into()).unwrap();
        }
        let found = st.found.expect("found");
        assert_eq!(quiet(&p, &["log", "-1", "--format=%s", &found]), "c3");
        assert!(bisect_mark(p.clone(), "nope".into()).is_err());
        assert!(!bisect_reset(p.clone()).unwrap().active);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn clean_preview_and_run() {
        let (p, dir) = init("clean");
        commit_file(&p, &dir, ".gitignore", "*.log\n", "init");
        std::fs::write(dir.join("junk.txt"), "x").unwrap();
        std::fs::write(dir.join("a.log"), "x").unwrap();
        std::fs::create_dir_all(dir.join("d")).unwrap();
        std::fs::write(dir.join("d/z.txt"), "x").unwrap();
        let prev = clean_preview(p.clone(), false).unwrap();
        assert!(prev.contains(&"junk.txt".to_string()) && prev.contains(&"d/".to_string()) && !prev.contains(&"a.log".to_string()), "{prev:?}");
        assert!(dir.join("junk.txt").exists(), "preview deletes nothing");
        assert!(clean_preview(p.clone(), true).unwrap().contains(&"a.log".to_string()));
        assert!(clean_run(p.clone(), vec!["../x".into()], false).is_err());
        assert!(clean_run(p.clone(), vec![":(top)*".into()], false).is_ok(), "magic is literal, matches nothing");
        assert!(dir.join("junk.txt").exists());
        clean_run(p.clone(), vec!["junk.txt".into(), "d/".into()], false).unwrap();
        assert!(!dir.join("junk.txt").exists() && !dir.join("d").exists() && dir.join("a.log").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn gitignore_edit_add_and_untrack() {
        let (p, dir) = init("ignore");
        commit_file(&p, &dir, "secret.env", "k\n", "init");
        gitignore_add(p.clone(), "/secret.env".into(), false, Some("secret.env".into())).unwrap();
        gitignore_add(p.clone(), "/secret.env".into(), false, None).unwrap();
        assert_eq!(gitignore_read(p.clone(), false).unwrap(), "/secret.env\n");
        assert_eq!(quiet(&p, &["ls-files"]), "", "untracked from index");
        assert!(dir.join("secret.env").exists(), "file kept on disk");
        gitignore_add(p.clone(), "*.tmp".into(), true, None).unwrap();
        assert!(gitignore_read(p.clone(), true).unwrap().contains("*.tmp"));
        gitignore_write(p.clone(), false, "a\nb\n".into()).unwrap();
        assert_eq!(gitignore_read(p.clone(), false).unwrap(), "a\nb\n");
        assert!(gitignore_add(p.clone(), "a\nb".into(), false, None).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn notes_roundtrip() {
        let (p, dir) = init("notes");
        commit_file(&p, &dir, "a.txt", "1\n", "init");
        let sha = quiet(&p, &["rev-parse", "HEAD"]);
        assert_eq!(note_get(p.clone(), sha.clone()).unwrap(), None);
        note_set(p.clone(), sha.clone(), "first\nnote".into()).unwrap();
        assert_eq!(note_get(p.clone(), sha.clone()).unwrap().as_deref(), Some("first\nnote"));
        note_set(p.clone(), sha.clone(), "edited".into()).unwrap();
        let l = notes_list(p.clone()).unwrap();
        assert_eq!((l.len(), l[0].note.as_str()), (1, "edited"));
        assert!(note_get(p.clone(), "--all".into()).is_err());
        note_delete(p.clone(), sha.clone()).unwrap();
        assert_eq!(note_get(p.clone(), sha).unwrap(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn patch_create_and_apply() {
        let (p, dir) = init("patch");
        commit_file(&p, &dir, "a.txt", "one\n", "init");
        commit_file(&p, &dir, "a.txt", "one\ntwo\n", "add two");
        let text = patch_create(p.clone(), Some("HEAD".into()), false).unwrap();
        assert!(text.contains("+two") && text.contains("Subject: [PATCH] add two"));
        assert!(patch_create(p.clone(), None, true).is_err(), "nothing staged");
        assert!(patch_create(p.clone(), Some("HEAD".into()), true).is_err());
        let file = dir.join("x.patch");
        patch_save(p.clone(), Some("HEAD".into()), false, file.to_string_lossy().to_string()).unwrap();
        git(&p, &["reset", "-q", "--hard", "HEAD~1"]).unwrap();
        let f = file.to_string_lossy().to_string();
        assert!(patch_apply(p.clone(), f.clone(), "check".into(), false).unwrap().contains("cleanly"));
        patch_apply(p.clone(), f.clone(), "apply".into(), false).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap().replace("\r\n", "\n"), "one\ntwo\n");
        git(&p, &["checkout", "-q", "--", "a.txt"]).unwrap();
        patch_apply(p.clone(), f.clone(), "am".into(), false).unwrap();
        assert_eq!(quiet(&p, &["log", "-1", "--format=%s"]), "add two");
        // staged patch
        std::fs::write(dir.join("a.txt"), "one\ntwo\nthree\n").unwrap();
        git(&p, &["add", "a.txt"]).unwrap();
        let sp = patch_create(p.clone(), None, true).unwrap();
        git(&p, &["reset", "-q", "--hard"]).unwrap();
        assert!(patch_apply_text(p.clone(), sp.clone(), true).is_ok());
        patch_apply_text(p.clone(), sp, false).unwrap();
        assert!(std::fs::read_to_string(dir.join("a.txt")).unwrap().contains("three"));
        assert!(patch_apply(p.clone(), "-x".into(), "apply".into(), false).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn hooks_signing_and_commit_ext() {
        let (p, dir) = init("hooks");
        commit_file(&p, &dir, "a.txt", "1\n", "init");
        assert!(hook_read(p.clone(), "../evil".into()).is_err());
        assert!(hook_write(p.clone(), "nope".into(), "x".into()).is_err());
        let state = |n: &str| hooks_list(p.clone()).unwrap().into_iter().find(|h| h.name == n).unwrap().state;
        assert_eq!(state("pre-commit"), "sample");
        hook_write(p.clone(), "pre-commit".into(), "#!/bin/sh\nexit 1\r\n".into()).unwrap();
        assert_eq!(state("pre-commit"), "enabled");
        assert_eq!(hook_read(p.clone(), "pre-commit".into()).unwrap(), "#!/bin/sh\nexit 1\n");
        std::fs::write(dir.join("a.txt"), "2\n").unwrap();
        git(&p, &["add", "-A"]).unwrap();
        if !cfg!(windows) {
            assert!(commit_ext(p.clone(), "blocked".into(), None, false, false).is_err(), "hook rejects");
        }
        commit_ext(p.clone(), "skipped hook".into(), Some(false), true, false).unwrap();
        assert_eq!(quiet(&p, &["log", "-1", "--format=%s"]), "skipped hook");
        hook_set_enabled(p.clone(), "pre-commit".into(), false).unwrap();
        assert_eq!(state("pre-commit"), "disabled");
        hook_set_enabled(p.clone(), "pre-commit".into(), true).unwrap();
        assert_eq!(state("pre-commit"), "enabled");
        hook_delete(p.clone(), "pre-commit".into()).unwrap();
        assert_eq!(state("pre-commit"), "sample");
        commit_ext(p.clone(), "amended\n\nbody".into(), None, false, true).unwrap();
        assert_eq!(quiet(&p, &["log", "-1", "--format=%s"]), "amended");
        assert!(commit_ext(p.clone(), "  ".into(), None, false, false).is_err());

        assert_eq!(commit_signature(p.clone(), "HEAD".into()).unwrap().status, "N");
        signing_set(p.clone(), "local".into(), Signing { format: "ssh".into(), key: "~/.ssh/id.pub".into(), gpgsign: true, program: String::new() }).unwrap();
        let s = signing_get(p.clone(), "local".into()).unwrap();
        assert_eq!((s.format.as_str(), s.key.as_str(), s.gpgsign), ("ssh", "~/.ssh/id.pub", true));
        assert!(signing_set(p.clone(), "local".into(), Signing { format: "bad".into(), ..Default::default() }).is_err());
        assert!(signing_set(p.clone(), "local".into(), Signing { key: "-x".into(), ..Default::default() }).is_err());
        signing_set(p.clone(), "local".into(), Signing::default()).unwrap();
        assert!(!signing_get(p.clone(), "local".into()).unwrap().gpgsign);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn items_store_and_template() {
        let dir = std::env::temp_dir().join(format!("githydra-ft-items-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        assert!(items_load(&dir, "snippets").unwrap().is_empty());
        assert!(items_load(&dir, "../x").is_err());
        let all = items_put(&dir, "snippets", Item { id: String::new(), name: "sig".into(), body: "Signed-off-by: me".into() }).unwrap();
        assert_eq!(all.len(), 1);
        let id = all[0].id.clone();
        let all = items_put(&dir, "snippets", Item { id: id.clone(), name: "sig2".into(), body: "b".into() }).unwrap();
        assert_eq!((all.len(), all[0].name.as_str()), (1, "sig2"));
        assert!(items_put(&dir, "snippets", Item { id: String::new(), name: " ".into(), body: "".into() }).is_err());
        assert!(items_remove(&dir, "snippets", &id).unwrap().is_empty());

        let (p, rd) = init("tmpl");
        assert_eq!(commit_template_get(p.clone()).unwrap(), None);
        std::fs::write(rd.join("tpl.txt"), "feat: \n").unwrap();
        git(&p, &["config", "commit.template", "tpl.txt"]).unwrap();
        assert_eq!(commit_template_get(p.clone()).unwrap().as_deref(), Some("feat: \n"));
        let _ = std::fs::remove_dir_all(&rd);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
