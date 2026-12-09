//! Tauri commands that mutate or inspect a repo through the system `git` (and a few libgit2 reads).

use crate::cli::{git, run, shell, Res};
use crate::provider::auth_args;
use git2::{DiffOptions, Repository};
use serde::{Deserialize, Serialize};

fn s(v: &str) -> String {
    v.to_string()
}
fn repo(path: &str) -> Res<Repository> {
    Repository::open(path).map_err(|x| x.to_string())
}
pub(crate) fn valid_ref(name: &str) -> Res<()> {
    if name.is_empty() || name.starts_with('-') || name.contains("..") || name.contains(' ') {
        return Err(format!("Invalid name: {name}"));
    }
    Ok(())
}

// ---------- branches, tags, history rewriting ----------

#[tauri::command(async)]
pub fn checkout(path: String, target: String) -> Res<String> {
    valid_ref(&target)?;
    // A remote branch like origin/foo checks out as a tracking branch foo.
    if let Some((remote, rest)) = target.split_once('/') {
        let is_remote = repo(&path)?.find_remote(remote).is_ok();
        if is_remote {
            return git(&path, &["checkout", "--track", &target]).or_else(|_| git(&path, &["checkout", rest]));
        }
    }
    git(&path, &["checkout", &target])
}

#[tauri::command(async)]
pub fn create_branch(path: String, name: String, from: Option<String>, checkout: bool) -> Res<String> {
    valid_ref(&name)?;
    let from = from.unwrap_or_else(|| "HEAD".into());
    if checkout {
        git(&path, &["checkout", "-b", &name, &from])
    } else {
        git(&path, &["branch", &name, &from])
    }
}

#[tauri::command(async)]
pub fn delete_branch(path: String, name: String, force: bool) -> Res<String> {
    valid_ref(&name)?;
    git(&path, &["branch", if force { "-D" } else { "-d" }, &name])
}

#[tauri::command(async)]
pub fn rename_branch(path: String, old: String, new: String) -> Res<String> {
    valid_ref(&old)?;
    valid_ref(&new)?;
    git(&path, &["branch", "-m", &old, &new])
}

/// `git merge`, with the choices the command line leaves to flags.
///
/// `ff`: `"only"` refuses a merge commit, `"no"` always records one, empty uses git's default.
/// `strategy`: an ort/recursive/ours/subtree-style strategy name, passed through to `-s`.
/// `squash`: stages the merge result without committing, so the caller still has to commit.
fn merge_args(branch: &str, squash: bool, ff: Option<&str>, strategy: Option<&str>) -> Res<Vec<String>> {
    let mut args = vec![s("merge")];
    match ff {
        None | Some("") => {}
        Some("only") => args.push(s("--ff-only")),
        Some("no") => args.push(s("--no-ff")),
        Some(x) => return Err(format!("Unknown fast-forward mode: {x}")),
    }
    if squash {
        args.push(s("--squash"));
    } else {
        // A squash never creates a commit, so `--no-edit` would be meaningless there.
        args.push(s("--no-edit"));
    }
    if let Some(st) = strategy.filter(|x| !x.trim().is_empty()) {
        // Strategy names are plain words (`ort`, `subtree`, ...). Refuse anything that could
        // become a second argument.
        if !st.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '+') {
            return Err(format!("Unknown merge strategy: {st}"));
        }
        args.extend([s("-s"), s(st)]);
    }
    args.push(s(branch));
    Ok(args)
}

#[tauri::command(async)]
pub fn merge(path: String, branch: String, squash: Option<bool>, ff: Option<String>, strategy: Option<String>) -> Res<String> {
    valid_ref(&branch)?;
    let args = merge_args(&branch, squash.unwrap_or(false), ff.as_deref(), strategy.as_deref())?;
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    git(&path, &refs)
}

#[tauri::command(async)]
pub fn rebase(path: String, onto: String) -> Res<String> {
    valid_ref(&onto)?;
    git(&path, &["rebase", &onto])
}

#[derive(Deserialize)]
pub struct TodoItem {
    action: String, // pick | squash | fixup | drop
    sha: String,
}

/// Interactive rebase: todo is the full ordered list (oldest first) of commits above `base`.
#[tauri::command(async)]
pub fn rebase_interactive(path: String, base: String, todo: Vec<TodoItem>) -> Res<String> {
    valid_ref(&base)?;
    let mut text = String::new();
    for t in &todo {
        if !matches!(t.action.as_str(), "pick" | "squash" | "fixup" | "drop") || t.sha.len() < 7 || !t.sha.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("Invalid rebase todo".into());
        }
        text.push_str(&format!("{} {}\n", t.action, t.sha));
    }
    let file = std::env::temp_dir().join(format!("githydra-todo-{}.txt", std::process::id()));
    std::fs::write(&file, text).map_err(|x| x.to_string())?;
    let editor = format!("cp '{}'", file.to_string_lossy().replace('\\', "/"));
    let r = run(&path, vec![s("rebase"), s("-i"), base], None, vec![(s("GIT_SEQUENCE_EDITOR"), editor)]);
    let _ = std::fs::remove_file(file);
    r
}

fn state_cmd(path: &str) -> Res<&'static str> {
    use git2::RepositoryState::*;
    Ok(match repo(path)?.state() {
        Merge => "merge",
        Rebase | RebaseInteractive | RebaseMerge | ApplyMailbox | ApplyMailboxOrRebase => "rebase",
        CherryPick | CherryPickSequence => "cherry-pick",
        Revert | RevertSequence => "revert",
        _ => return Err("No operation in progress".into()),
    })
}
#[tauri::command(async)]
pub fn op_continue(path: String) -> Res<String> {
    let c = state_cmd(&path)?;
    git(&path, &[c, "--continue"])
}
#[tauri::command(async)]
pub fn op_abort(path: String) -> Res<String> {
    let c = state_cmd(&path)?;
    git(&path, &[c, "--abort"])
}
#[tauri::command(async)]
pub fn op_skip(path: String) -> Res<String> {
    let c = state_cmd(&path)?;
    git(&path, &[c, "--skip"])
}

#[tauri::command(async)]
pub fn cherry_pick(path: String, sha: String) -> Res<String> {
    valid_ref(&sha)?;
    git(&path, &["cherry-pick", &sha])
}
#[tauri::command(async)]
pub fn revert_commit(path: String, sha: String) -> Res<String> {
    valid_ref(&sha)?;
    git(&path, &["revert", "--no-edit", &sha])
}
#[tauri::command(async)]
pub fn reset(path: String, sha: String, mode: String) -> Res<String> {
    valid_ref(&sha)?;
    let flag = match mode.as_str() {
        "soft" => "--soft",
        "mixed" => "--mixed",
        "hard" => "--hard",
        "keep" => "--keep",
        _ => return Err("bad reset mode".into()),
    };
    git(&path, &["reset", flag, &sha])
}

#[tauri::command(async)]
pub fn stash_push(path: String, message: Option<String>) -> Res<String> {
    match message.filter(|m| !m.trim().is_empty()) {
        Some(m) => git(&path, &["stash", "push", "--include-untracked", "-m", &m]),
        None => git(&path, &["stash", "push", "--include-untracked"]),
    }
}
#[tauri::command(async)]
pub fn stash_apply(path: String, index: usize, drop: bool) -> Res<String> {
    let r = format!("stash@{{{index}}}");
    git(&path, &["stash", if drop { "pop" } else { "apply" }, &r])
}
#[tauri::command(async)]
pub fn stash_drop(path: String, index: usize) -> Res<String> {
    git(&path, &["stash", "drop", &format!("stash@{{{index}}}")])
}

#[tauri::command(async)]
pub fn tag_create(path: String, name: String, sha: Option<String>, message: Option<String>, sign: Option<bool>) -> Res<String> {
    valid_ref(&name)?;
    let sha = sha.unwrap_or_else(|| "HEAD".into());
    valid_ref(&sha)?;
    let message = message.filter(|m| !m.trim().is_empty());
    if sign.unwrap_or(false) {
        // git can only sign an annotated tag, so it needs a message.
        let m = message.ok_or_else(|| "A signed tag needs a message. Add one, or clear Sign.".to_string())?;
        return git(&path, &["tag", "-s", &name, &sha, "-m", &m]);
    }
    match message {
        Some(m) => git(&path, &["tag", "-a", &name, &sha, "-m", &m]),
        None => git(&path, &["tag", &name, &sha]),
    }
}
#[tauri::command(async)]
pub fn tag_delete(path: String, name: String) -> Res<String> {
    valid_ref(&name)?;
    git(&path, &["tag", "-d", &name])
}

// ---------- remotes ----------

fn remote_url(path: &str, remote: &str) -> String {
    git(path, &["remote", "get-url", remote]).unwrap_or_default()
}
pub(crate) fn with_auth(path: &str, remote: &str, args: &[&str]) -> Vec<String> {
    let mut v = auth_args(&remote_url(path, remote));
    v.extend(args.iter().map(|a| a.to_string()));
    v
}

#[tauri::command(async)]
pub fn fetch(path: String, remote: Option<String>) -> Res<String> {
    crate::remotes::fetch_remotes(&path, remote)
}

#[tauri::command(async)]
pub fn pull(path: String, rebase: bool) -> Res<String> {
    let args = if rebase { ["pull", "--rebase"] } else { ["pull", "--no-rebase"] };
    let remote = crate::remotes::default_remote(&path)?;
    run(&path, with_auth(&path, &remote, &args), None, vec![])
}

#[tauri::command(async)]
pub fn push(path: String, force: bool) -> Res<String> {
    let has_upstream = git(&path, &["rev-parse", "--abbrev-ref", "@{u}"]).is_ok();
    let mut args = vec!["push"];
    if force {
        args.push("--force-with-lease");
    }
    let remote = crate::remotes::default_remote(&path)?;
    if !has_upstream {
        args.extend(["-u", remote.as_str(), "HEAD"]);
    }
    run(&path, with_auth(&path, &remote, &args), None, vec![])
}

/// Arguments for `git clone`, so the flag handling can be tested without a network.
fn clone_args(url: &str, dest: &str, depth: Option<u32>, branch: Option<&str>, subs: bool) -> Res<Vec<String>> {
    if !(url.starts_with("https://") || url.starts_with("http://") || url.starts_with("git@") || url.starts_with("ssh://")) {
        return Err("Enter an https:// or SSH repository URL".into());
    }
    let mut args = vec![s("clone")];
    if let Some(d) = depth.filter(|d| *d > 0) {
        if d > 1_000_000 {
            return Err("Depth looks wrong".into());
        }
        args.extend([s("--depth"), d.to_string()]);
    }
    if let Some(b) = branch.map(str::trim).filter(|b| !b.is_empty()) {
        valid_ref(b)?;
        args.extend([s("--branch"), s(b)]);
    }
    if subs {
        args.push(s("--recurse-submodules"));
    }
    args.extend([s("--"), s(url), s(dest)]);
    Ok(args)
}

#[tauri::command(async)]
pub fn clone_repo(url: String, dest: String, depth: Option<u32>, branch: Option<String>, subs: Option<bool>) -> Res<String> {
    let parent = std::path::Path::new(&dest).parent().ok_or("bad destination")?;
    let args = clone_args(&url, &dest, depth, branch.as_deref(), subs.unwrap_or(false))?;
    std::fs::create_dir_all(parent).map_err(|x| x.to_string())?;
    let mut full = auth_args(&url);
    full.extend(args);
    run(&s(parent.to_str().unwrap_or(".")), full, None, vec![])?;
    Ok(dest)
}

#[tauri::command(async)]
pub fn init_repo(path: String) -> Res<String> {
    std::fs::create_dir_all(&path).map_err(|x| x.to_string())?;
    git(&path, &["init"])
}

#[tauri::command(async)]
pub fn remote_add(path: String, name: String, url: String) -> Res<String> {
    valid_ref(&name)?;
    git(&path, &["remote", "add", &name, &url])
}
#[tauri::command(async)]
pub fn remote_remove(path: String, name: String) -> Res<String> {
    valid_ref(&name)?;
    git(&path, &["remote", "remove", &name])
}

// ---------- working tree ----------

#[tauri::command(async)]
pub fn discard(path: String, files: Vec<String>) -> Res<()> {
    for f in files {
        if f.starts_with('-') {
            return Err("bad path".into());
        }
        if git(&path, &["ls-files", "--error-unmatch", "--", &f]).is_ok() {
            git(&path, &["restore", "--source=HEAD", "--staged", "--worktree", "--", &f])
                .or_else(|_| git(&path, &["rm", "-f", "--cached", "--", &f]))?;
        } else {
            git(&path, &["clean", "-f", "-d", "--", &f])?;
        }
    }
    Ok(())
}

#[tauri::command(async)]
pub fn amend(path: String, message: Option<String>) -> Res<String> {
    match message.filter(|m| !m.trim().is_empty()) {
        Some(m) => git(&path, &["commit", "--amend", "-m", &m]),
        None => git(&path, &["commit", "--amend", "--no-edit"]),
    }
}

/// Stage or unstage part of a diff (hunk / line staging). `patch` is a unified diff.
#[tauri::command(async)]
pub fn apply_patch(path: String, patch: String, reverse: bool) -> Res<()> {
    let mut args = vec![s("apply"), s("--cached"), s("--recount"), s("--whitespace=nowarn")];
    if reverse {
        args.push(s("--reverse"));
    }
    args.push(s("-"));
    run(&path, args, Some(patch), vec![]).map(|_| ())
}

#[tauri::command(async)]
pub fn read_file(path: String, file: String) -> Res<String> {
    let p = std::path::Path::new(&path).join(&file);
    if file.contains("..") {
        return Err("bad path".into());
    }
    std::fs::read_to_string(p).map_err(|x| x.to_string())
}

/// Write a resolved file and stage it.
#[tauri::command(async)]
pub fn write_resolution(path: String, file: String, content: String) -> Res<()> {
    if file.contains("..") || file.starts_with('-') {
        return Err("bad path".into());
    }
    std::fs::write(std::path::Path::new(&path).join(&file), content).map_err(|x| x.to_string())?;
    git(&path, &["add", "--", &file]).map(|_| ())
}

#[tauri::command(async)]
pub fn resolve_side(path: String, file: String, side: String) -> Res<()> {
    let flag = match side.as_str() {
        "ours" => "--ours",
        "theirs" => "--theirs",
        _ => return Err("bad side".into()),
    };
    git(&path, &["checkout", flag, "--", &file])?;
    git(&path, &["add", "--", &file]).map(|_| ())
}

// ---------- commit inspection ----------

#[derive(Serialize)]
pub struct CommitFile {
    path: String,
    status: char,
    additions: usize,
    deletions: usize,
}
#[derive(Serialize)]
pub struct CommitDetail {
    id: String,
    message: String,
    author: String,
    email: String,
    time: i64,
    parents: Vec<String>,
    files: Vec<CommitFile>,
}

#[tauri::command(async)]
pub fn commit_detail(path: String, sha: String) -> Res<CommitDetail> {
    let r = repo(&path)?;
    let c = r.revparse_single(&sha).and_then(|o| o.peel_to_commit()).map_err(|x| x.to_string())?;
    let tree = c.tree().map_err(|x| x.to_string())?;
    let parent_tree = c.parent(0).ok().and_then(|p| p.tree().ok());
    let mut diff = r.diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), None).map_err(|x| x.to_string())?;
    diff.find_similar(None).map_err(|x| x.to_string())?;
    let mut files = vec![];
    for i in 0..diff.deltas().len() {
        let d = diff.get_delta(i).ok_or("delta")?;
        let (add, del) = match git2::Patch::from_diff(&diff, i).map_err(|x| x.to_string())? {
            Some(p) => p.line_stats().map(|(_, a, d)| (a, d)).unwrap_or((0, 0)),
            None => (0, 0),
        };
        use git2::Delta::*;
        let status = match d.status() {
            Added => 'A',
            Deleted => 'D',
            Renamed => 'R',
            Copied => 'C',
            _ => 'M',
        };
        let p = d.new_file().path().or(d.old_file().path()).map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default();
        files.push(CommitFile { path: p, status, additions: add, deletions: del });
    }
    let a = c.author();
    Ok(CommitDetail {
        id: c.id().to_string(),
        message: c.message().unwrap_or("").to_string(),
        author: a.name().unwrap_or("?").to_string(),
        email: a.email().unwrap_or("").to_string(),
        time: c.time().seconds(),
        parents: c.parent_ids().map(|p| p.to_string()).collect(),
        files,
    })
}

#[tauri::command(async)]
pub fn commit_file_diff(path: String, sha: String, file: String) -> Res<String> {
    let r = repo(&path)?;
    let c = r.revparse_single(&sha).and_then(|o| o.peel_to_commit()).map_err(|x| x.to_string())?;
    let tree = c.tree().map_err(|x| x.to_string())?;
    let parent_tree = c.parent(0).ok().and_then(|p| p.tree().ok());
    let mut o = DiffOptions::new();
    o.pathspec(&file);
    let diff = r.diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), Some(&mut o)).map_err(|x| x.to_string())?;
    let mut out = String::new();
    diff.print(git2::DiffFormat::Patch, |_, _, l| {
        if matches!(l.origin(), '+' | '-' | ' ') {
            out.push(l.origin());
        }
        out.push_str(&String::from_utf8_lossy(l.content()));
        true
    })
    .map_err(|x| x.to_string())?;
    Ok(out)
}

#[derive(Serialize)]
pub struct BlameLine {
    sha: String,
    author: String,
    time: i64,
    text: String,
}

/// `git blame` arguments. A repo that carries `.git-blame-ignore-revs` (the usual convention for
/// skipping reformat commits) is honoured automatically; without it blame is unchanged.
fn blame_args(file: &str, ignore_file: bool) -> Vec<String> {
    let mut a = vec![s("blame"), s("--line-porcelain")];
    if ignore_file {
        a.extend([s("--ignore-revs-file"), s(".git-blame-ignore-revs")]);
    }
    a.extend([s("--"), s(file)]);
    a
}

#[tauri::command(async)]
pub fn blame(path: String, file: String) -> Res<Vec<BlameLine>> {
    if file.starts_with('-') {
        return Err("bad path".into());
    }
    let ignore = std::path::Path::new(&path).join(".git-blame-ignore-revs").is_file();
    let args = blame_args(&file, ignore);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = git(&path, &refs)?;
    Ok(parse_blame(&out))
}

pub fn parse_blame(out: &str) -> Vec<BlameLine> {
    let mut lines = vec![];
    let (mut sha, mut author, mut time) = (String::new(), String::new(), 0i64);
    for l in out.lines() {
        if let Some(t) = l.strip_prefix('\t') {
            lines.push(BlameLine { sha: sha.clone(), author: author.clone(), time, text: t.to_string() });
        } else if let Some(a) = l.strip_prefix("author ") {
            author = a.to_string();
        } else if let Some(t) = l.strip_prefix("author-time ") {
            time = t.parse().unwrap_or(0);
        } else if l.len() >= 40 && l.as_bytes()[..40].iter().all(|b| b.is_ascii_hexdigit()) && l.as_bytes().get(40) == Some(&b' ') {
            sha = l[..40].to_string();
        }
    }
    lines
}

#[derive(Serialize)]
pub struct HistoryEntry {
    sha: String,
    author: String,
    time: i64,
    summary: String,
}

#[tauri::command(async)]
pub fn file_history(path: String, file: String) -> Res<Vec<HistoryEntry>> {
    if file.starts_with('-') {
        return Err("bad path".into());
    }
    let out = git(&path, &["log", "--follow", "--format=%H%x1f%an%x1f%at%x1f%s", "-n", "500", "--", &file])?;
    Ok(out
        .lines()
        .filter_map(|l| {
            let mut p = l.split('\x1f');
            Some(HistoryEntry { sha: p.next()?.into(), author: p.next()?.into(), time: p.next()?.parse().ok()?, summary: p.next()?.into() })
        })
        .collect())
}

// ---------- reflog / undo ----------

#[derive(Serialize)]
pub struct ReflogEntry {
    old: String,
    new: String,
    message: String,
}

#[tauri::command(async)]
pub fn reflog(path: String, limit: usize) -> Res<Vec<ReflogEntry>> {
    let r = repo(&path)?;
    let log = r.reflog("HEAD").map_err(|x| x.to_string())?;
    Ok(log
        .iter()
        .take(limit)
        .map(|e| ReflogEntry { old: e.id_old().to_string(), new: e.id_new().to_string(), message: e.message().unwrap_or("").to_string() })
        .collect())
}

// ---------- submodules, worktrees, LFS, terminal ----------

#[derive(Serialize)]
pub struct Submodule {
    name: String,
    path: String,
    url: String,
}

#[tauri::command(async)]
pub fn submodules(path: String) -> Res<Vec<Submodule>> {
    let r = repo(&path)?;
    Ok(r.submodules()
        .map_err(|x| x.to_string())?
        .iter()
        .map(|m| Submodule { name: m.name().unwrap_or("").into(), path: m.path().to_string_lossy().into(), url: m.url().unwrap_or("").into() })
        .collect())
}
#[tauri::command(async)]
pub fn submodule_update(path: String) -> Res<String> {
    git(&path, &["submodule", "update", "--init", "--recursive"])
}

/// A submodule path is repo-relative. Refuse anything that could escape the repo or look like a flag.
fn sub_path(dir: &str) -> Res<&str> {
    let d = dir.trim();
    if d.is_empty() || d.starts_with('-') || d.contains("..") || std::path::Path::new(d).is_absolute() {
        return Err("Enter the submodule path inside the repository, like vendor/lib".into());
    }
    Ok(d)
}

#[tauri::command(async)]
pub fn submodule_add(path: String, url: String, dir: String) -> Res<String> {
    let url = url.trim();
    if url.is_empty() || url.starts_with('-') {
        return Err("Enter the submodule's repository URL".into());
    }
    let d = sub_path(&dir)?;
    let mut args: Vec<String> = vec![];
    if url.starts_with("file://") {
        // git blocks the file transport by default because a *repository* could otherwise make a
        // clone reach into the local disk. Adding a local submodule by hand is the user's own
        // choice, so allow it for this one command only.
        args.extend([s("-c"), s("protocol.file.allow=always")]);
    }
    args.extend([s("submodule"), s("add"), s("--"), s(url), s(d)]);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    git(&path, &refs)
}

#[tauri::command(async)]
pub fn submodule_sync(path: String) -> Res<String> {
    git(&path, &["submodule", "sync", "--recursive"])
}

/// Unregister a submodule: deinit, remove from the index and `.gitmodules`, drop the cached clone.
#[tauri::command(async)]
pub fn submodule_remove(path: String, dir: String) -> Res<String> {
    let d = sub_path(&dir)?;
    // deinit first, otherwise rm refuses to delete a checked-out submodule.
    let _ = git(&path, &["submodule", "deinit", "-f", "--", d]);
    git(&path, &["rm", "-f", "--", d])?;
    if let Ok(r) = repo(&path) {
        let _ = std::fs::remove_dir_all(r.path().join("modules").join(d));
    }
    Ok(format!("Removed submodule {d}"))
}

#[derive(Serialize)]
pub struct Worktree {
    path: String,
    branch: String,
}
#[tauri::command(async)]
pub fn worktrees(path: String) -> Res<Vec<Worktree>> {
    let out = git(&path, &["worktree", "list", "--porcelain"])?;
    let mut v: Vec<Worktree> = vec![];
    for l in out.lines() {
        if let Some(p) = l.strip_prefix("worktree ") {
            v.push(Worktree { path: p.into(), branch: String::new() });
        } else if let (Some(b), Some(w)) = (l.strip_prefix("branch "), v.last_mut()) {
            w.branch = b.trim_start_matches("refs/heads/").into();
        }
    }
    Ok(v)
}
#[tauri::command(async)]
pub fn worktree_add(path: String, dir: String, branch: String) -> Res<String> {
    valid_ref(&branch)?;
    git(&path, &["worktree", "add", &dir, &branch])
}
#[tauri::command(async)]
pub fn worktree_remove(path: String, dir: String) -> Res<String> {
    git(&path, &["worktree", "remove", &dir])
}

#[tauri::command(async)]
pub fn lfs_files(path: String) -> Res<String> {
    git(&path, &["lfs", "ls-files"]).map_err(|e| if e.contains("not a git command") { "Git LFS is not installed (https://git-lfs.com)".into() } else { e })
}
#[tauri::command(async)]
pub fn lfs_track(path: String, pattern: String) -> Res<String> {
    if pattern.starts_with('-') {
        return Err("bad pattern".into());
    }
    git(&path, &["lfs", "track", &pattern]).map_err(|e| if e.contains("not a git command") { "Git LFS is not installed (https://git-lfs.com)".into() } else { e })
}

#[derive(Serialize)]
pub struct TermResult {
    output: String,
    code: i32,
}
#[tauri::command(async)]
pub fn terminal_run(path: String, line: String) -> Res<TermResult> {
    let (output, code) = shell(&path, &line)?;
    Ok(TermResult { output, code })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn init(name: &str) -> (String, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("githydra-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.to_string_lossy().to_string();
        git(&p, &["init", "-q", "-b", "main"]).unwrap();
        git(&p, &["config", "user.name", "T"]).unwrap();
        git(&p, &["config", "user.email", "t@t"]).unwrap();
        (p, dir)
    }
    fn commit_file(p: &str, dir: &std::path::Path, f: &str, body: &str, msg: &str) {
        std::fs::write(dir.join(f), body).unwrap();
        git(p, &["add", "-A"]).unwrap();
        git(p, &["commit", "-q", "-m", msg]).unwrap();
    }

    #[test]
    fn branch_merge_conflict_abort_and_undo() {
        let (p, dir) = init("merge");
        commit_file(&p, &dir, "f.txt", "base\n", "base");
        create_branch(p.clone(), "feat".into(), None, true).unwrap();
        commit_file(&p, &dir, "f.txt", "feature\n", "feat change");
        checkout(p.clone(), "main".into()).unwrap();
        commit_file(&p, &dir, "f.txt", "main\n", "main change");

        let err = merge(p.clone(), "feat".into(), None, None, None).unwrap_err();
        assert!(err.contains("CONFLICT"), "{err}");
        assert_eq!(state_cmd(&p).unwrap(), "merge");
        resolve_side(p.clone(), "f.txt".into(), "theirs".into()).unwrap();
        op_continue(p.clone()).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("f.txt")).unwrap().trim(), "feature");

        // undo the merge through reflog: reset --keep to the previous HEAD
        let before = reflog(p.clone(), 5).unwrap();
        reset(p.clone(), before[0].old.clone(), "keep".into()).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("f.txt")).unwrap().trim(), "main");

        // merge + abort
        merge(p.clone(), "feat".into(), None, None, None).unwrap_err();
        op_abort(p.clone()).unwrap();
        assert!(state_cmd(&p).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn stash_tag_discard_hunk_patch_and_interactive_rebase() {
        let (p, dir) = init("misc");
        commit_file(&p, &dir, "a.txt", "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n", "c1");
        commit_file(&p, &dir, "b.txt", "b\n", "c2");
        commit_file(&p, &dir, "c.txt", "c\n", "c3");

        // stash
        std::fs::write(dir.join("a.txt"), "changed\n").unwrap();
        stash_push(p.clone(), Some("wip".into())).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap().lines().count(), 10);
        stash_apply(p.clone(), 0, true).unwrap();
        discard(p.clone(), vec!["a.txt".into()]).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap().lines().count(), 10);

        // tags
        tag_create(p.clone(), "v1".into(), None, Some("release".into()), None).unwrap();
        assert!(git(&p, &["tag"]).unwrap().contains("v1"));
        tag_delete(p.clone(), "v1".into()).unwrap();
        // a signed tag without a message is a usage error, not a silent lightweight tag
        assert!(tag_create(p.clone(), "v2".into(), None, None, Some(true)).unwrap_err().contains("message"));

        // hunk staging: change lines 1 and 10 -> two hunks; stage only the first via a hand-built patch
        std::fs::write(dir.join("a.txt"), "ONE\n2\n3\n4\n5\n6\n7\n8\n9\nTEN\n").unwrap();
        let full = crate::diff_file(p.clone(), "a.txt".into(), false).unwrap();
        let first_hunk_end = full.match_indices("\n@@").nth(1).map(|(i, _)| i + 1).unwrap();
        apply_patch(p.clone(), full[..first_hunk_end].to_string(), false).unwrap();
        let staged = crate::diff_file(p.clone(), "a.txt".into(), true).unwrap();
        assert!(staged.contains("+ONE") && !staged.contains("+TEN"), "{staged}");
        apply_patch(p.clone(), staged, true).unwrap(); // unstage it again
        assert!(!crate::diff_file(p.clone(), "a.txt".into(), true).unwrap().contains("+ONE"));
        discard(p.clone(), vec!["a.txt".into()]).unwrap();

        // interactive rebase: drop c2, keep c3
        let log = git(&p, &["log", "--format=%H", "--reverse"]).unwrap();
        let shas: Vec<&str> = log.lines().collect();
        rebase_interactive(
            p.clone(),
            shas[0].to_string(),
            vec![TodoItem { action: "drop".into(), sha: shas[1].into() }, TodoItem { action: "pick".into(), sha: shas[2].into() }],
        )
        .unwrap();
        assert_eq!(git(&p, &["log", "--format=%s"]).unwrap().lines().collect::<Vec<_>>(), vec!["c3", "c1"]);
        assert!(!dir.join("b.txt").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn commit_detail_blame_history_and_terminal() {
        let (p, dir) = init("insp");
        commit_file(&p, &dir, "x.txt", "a\nb\n", "first");
        commit_file(&p, &dir, "x.txt", "a\nB\n", "second");
        let sha = git(&p, &["rev-parse", "HEAD"]).unwrap();
        let d = commit_detail(p.clone(), sha.clone()).unwrap();
        assert_eq!((d.files.len(), d.files[0].additions, d.files[0].deletions), (1, 1, 1));
        assert!(commit_file_diff(p.clone(), sha, "x.txt".into()).unwrap().contains("+B"));
        let b = blame(p.clone(), "x.txt".into()).unwrap();
        assert_eq!(b.len(), 2);
        assert_ne!(b[0].sha, b[1].sha);
        assert_eq!(file_history(p.clone(), "x.txt".into()).unwrap().len(), 2);
        let t = terminal_run(p.clone(), "echo hello".into()).unwrap();
        assert!(t.output.contains("hello") && t.code == 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn clone_and_push_between_local_repos() {
        let (src, sdir) = init("src");
        commit_file(&src, &sdir, "r.txt", "1\n", "one");
        let dest = std::env::temp_dir().join(format!("githydra-clone-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dest);
        // local-path clone is refused by the URL check; use a file:// URL via git directly for the push path
        assert!(clone_repo(src.clone(), dest.to_string_lossy().to_string(), None, None, None).is_err());
        git(&src, &["config", "receive.denyCurrentBranch", "ignore"]).unwrap();
        let dp = dest.to_string_lossy().to_string();
        std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
        git(&src, &["clone", "-q", &src, &dp]).unwrap();
        git(&dp, &["config", "user.name", "T"]).unwrap();
        git(&dp, &["config", "user.email", "t@t"]).unwrap();
        commit_file(&dp, &dest, "r.txt", "2\n", "two");
        push(dp.clone(), false).unwrap();
        fetch(dp.clone(), None).unwrap();
        pull(dp.clone(), false).unwrap();
        let _ = std::fs::remove_dir_all(&dest);
        let _ = std::fs::remove_dir_all(&sdir);
    }

    #[test]
    fn merge_options_ff_squash_and_strategy() {
        let (p, dir) = init("mergeopts");
        commit_file(&p, &dir, "a.txt", "base\n", "base");
        create_branch(p.clone(), "feat".into(), None, true).unwrap();
        commit_file(&p, &dir, "b.txt", "feat\n", "feat");
        checkout(p.clone(), "main".into()).unwrap();
        commit_file(&p, &dir, "c.txt", "main\n", "main");

        // --no-ff always records a merge commit, even when a fast-forward was possible.
        merge(p.clone(), "feat".into(), None, Some("no".into()), None).unwrap();
        assert_eq!(git(&p, &["rev-list", "--parents", "-n", "1", "HEAD"]).unwrap().split_whitespace().count(), 3);

        // Diverge main from a side branch, then refuse the merge with --ff-only.
        let at = git(&p, &["rev-parse", "HEAD"]).unwrap();
        create_branch(p.clone(), "side".into(), Some(at), true).unwrap();
        commit_file(&p, &dir, "d.txt", "side\n", "side");
        checkout(p.clone(), "main".into()).unwrap();
        commit_file(&p, &dir, "e.txt", "main\n", "diverge");
        assert!(merge(p.clone(), "side".into(), None, Some("only".into()), None).unwrap_err().contains("fast-forward"));

        // Squash stages the change and leaves HEAD alone.
        let head = git(&p, &["rev-parse", "HEAD"]).unwrap();
        merge(p.clone(), "side".into(), Some(true), None, None).unwrap();
        assert_eq!(git(&p, &["rev-parse", "HEAD"]).unwrap(), head);
        assert!(git(&p, &["diff", "--cached", "--name-only"]).unwrap().contains("d.txt"));
        git(&p, &["reset", "--hard", "-q"]).unwrap();

        // Argument building: a strategy is passed through, a flag-shaped one is refused.
        let a = merge_args("feat", false, Some("no"), Some("ours")).unwrap();
        assert!(a.windows(2).any(|w| w[0] == "-s" && w[1] == "ours"));
        assert_eq!(a.last().map(String::as_str), Some("feat"));
        assert!(merge_args("feat", false, None, Some("--upload-pack=x")).is_err());
        assert!(merge_args("feat", false, Some("sometimes"), None).is_err());
        assert!(!merge_args("feat", true, None, None).unwrap().iter().any(|a| a == "--no-edit"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn clone_flags_and_limits() {
        let a = clone_args("https://h/x.git", "C:/tmp/x", Some(1), Some("dev"), true).unwrap();
        assert!(a.windows(2).any(|w| w[0] == "--depth" && w[1] == "1"));
        assert!(a.windows(2).any(|w| w[0] == "--branch" && w[1] == "dev"));
        assert!(a.iter().any(|x| x == "--recurse-submodules"));
        let tail: Vec<&str> = a[a.len() - 3..].iter().map(String::as_str).collect();
        assert_eq!(tail, ["--", "https://h/x.git", "C:/tmp/x"]);
        // A full clone has no extra flags, and bad input never reaches git.
        assert_eq!(clone_args("https://h/x.git", "d", None, None, false).unwrap().len(), 4);
        assert_eq!(clone_args("https://h/x.git", "d", Some(0), None, false).unwrap().len(), 4);
        assert!(clone_args("ftp://h/x.git", "d", None, None, false).is_err());
        assert!(clone_args("https://h/x.git", "d", None, Some("--upload-pack=x"), false).is_err());
        assert!(clone_args("https://h/x.git", "d", Some(9_000_000), None, false).is_err());
    }

    #[test]
    fn blame_respects_the_ignore_file() {
        let args = blame_args("a.txt", false);
        let plain: Vec<&str> = args.iter().map(String::as_str).collect();
        assert_eq!(plain, ["blame", "--line-porcelain", "--", "a.txt"]);
        let ignored = blame_args("a.txt", true);
        assert!(ignored.windows(2).any(|w| w[0] == "--ignore-revs-file" && w[1] == ".git-blame-ignore-revs"));
        assert_eq!(ignored.last().map(String::as_str), Some("a.txt"));
        // A repo with the file still blames, and a missing file changes nothing.
        let (p, dir) = init("blameignore");
        commit_file(&p, &dir, "a.txt", "one\ntwo\n", "first");
        std::fs::write(dir.join(".git-blame-ignore-revs"), format!("{}\n", git(&p, &["rev-parse", "HEAD"]).unwrap())).unwrap();
        assert_eq!(blame(p.clone(), "a.txt".into()).unwrap().len(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn submodule_add_sync_and_remove() {
        let (lib, libdir) = init("sublib");
        commit_file(&lib, &libdir, "lib.txt", "x\n", "lib");
        let (p, dir) = init("super");
        commit_file(&p, &dir, "a.txt", "a\n", "a");
        let url = format!("file:///{}", lib.replace('\\', "/"));
        submodule_add(p.clone(), url, "vendor/lib".into()).unwrap();
        assert!(std::fs::read_to_string(dir.join(".gitmodules")).unwrap().contains("vendor/lib"));
        assert_eq!(submodules(p.clone()).unwrap().len(), 1);
        submodule_sync(p.clone()).unwrap();
        submodule_remove(p.clone(), "vendor/lib".into()).unwrap();
        assert!(submodules(p.clone()).unwrap().is_empty());
        assert!(!dir.join("vendor/lib").exists());
        // Paths that could leave the repo or look like flags are refused.
        assert!(submodule_add(p.clone(), "https://x/y".into(), "../escape".into()).is_err());
        assert!(submodule_remove(p.clone(), "C:/Windows".into()).is_err());
        assert!(submodule_remove(p, "vendor/none".into()).is_err());
        let _ = std::fs::remove_dir_all(&libdir);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
