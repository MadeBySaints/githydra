//! Graph / diff / merge-preview commands.

use base64::Engine;
use git2::{DiffFormat, DiffOptions, Repository};
use serde::Serialize;
use std::collections::HashSet;
use std::path::Path;
use std::process::{Command, Stdio};

type Res<T> = Result<T, String>;
fn e<E: std::fmt::Display>(x: E) -> String {
    x.to_string()
}
fn open(path: &str) -> Res<Repository> {
    Repository::open(path).map_err(|x| format!("Not a git repository: {path} ({x})"))
}
fn safe_rel(file: &str) -> Res<()> {
    let p = Path::new(file);
    if file.is_empty() || file.starts_with('-') || p.is_absolute() || p.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err("bad path".into());
    }
    Ok(())
}

/// Paged commit log with optional ref hiding. `hidden` holds keys like `branch:main`, `remote:origin/main`, `tag:v1`.
#[tauri::command(async)]
pub fn commit_log_page(path: String, skip: usize, limit: usize, hidden: Vec<String>, only_current: bool, pinned: Option<String>) -> Res<Vec<crate::graph::CommitRow>> {
    let set: HashSet<String> = hidden.into_iter().collect();
    crate::graph::log_page(&open(&path)?, skip, limit.min(5_000), &set, only_current, pinned.as_deref())
}

#[derive(Serialize)]
pub struct CommitStat {
    pub sha: String,
    pub files: usize,
    pub additions: usize,
    pub deletions: usize,
}

/// Change size of each commit against its first parent, for the graph's "Changes" column.
#[tauri::command(async)]
pub fn commit_stats(path: String, shas: Vec<String>) -> Res<Vec<CommitStat>> {
    let repo = open(&path)?;
    let mut out = vec![];
    for sha in shas.into_iter().take(200) {
        let Ok(c) = git2::Oid::from_str(&sha).and_then(|id| repo.find_commit(id)) else { continue };
        let old = c.parents().next().and_then(|p| p.tree().ok());
        let diff = repo.diff_tree_to_tree(old.as_ref(), Some(&c.tree().map_err(e)?), None).map_err(e)?;
        let s = diff.stats().map_err(e)?;
        out.push(CommitStat { sha, files: s.files_changed(), additions: s.insertions(), deletions: s.deletions() });
    }
    Ok(out)
}

// ---------- merge preview ----------

#[derive(Serialize, Debug, PartialEq, Default)]
pub struct MergeSim {
    pub supported: bool,
    pub clean: bool,
    pub conflicts: Vec<String>,
    pub note: String,
}

/// Interpret `git merge-tree --write-tree --name-only --no-messages -z` output and exit code.
pub fn parse_merge_tree(stdout: &str, code: Option<i32>, stderr: &str) -> MergeSim {
    match code {
        Some(0) => MergeSim { supported: true, clean: true, ..Default::default() },
        Some(1) => {
            let mut parts = stdout.split('\0');
            let _tree = parts.next();
            let mut conflicts: Vec<String> = vec![];
            for p in parts {
                if p.is_empty() {
                    break;
                }
                if !conflicts.iter().any(|c| c == p) {
                    conflicts.push(p.to_string());
                }
            }
            MergeSim { supported: true, clean: false, conflicts, note: String::new() }
        }
        _ => {
            let low = stderr.to_lowercase();
            let old = low.contains("unknown option") || low.contains("usage:") || low.contains("write-tree") || low.contains("not a git command");
            MergeSim {
                supported: false,
                clean: false,
                conflicts: vec![],
                note: if old {
                    "Dry-run needs git 2.38 or newer (git merge-tree --write-tree). Update git for conflict previews; the merge itself still works.".into()
                } else {
                    format!("Could not simulate the merge: {}", stderr.trim())
                },
            }
        }
    }
}

#[derive(Serialize)]
pub struct PreviewCommit {
    pub id: String,
    pub short: String,
    pub summary: String,
    pub author: String,
}
#[derive(Serialize)]
pub struct PreviewFile {
    pub path: String,
    pub status: String,
}
#[derive(Serialize)]
pub struct MergePreview {
    pub sim: MergeSim,
    pub commits: Vec<PreviewCommit>,
    pub files: Vec<PreviewFile>,
    pub already_merged: bool,
    pub fast_forward: bool,
}

fn raw_git(path: &str, args: &[&str]) -> Res<(String, String, Option<i32>)> {
    let mut cmd = Command::new("git");
    cmd.args(args).current_dir(path).env("GIT_TERMINAL_PROMPT", "0").env("GIT_PAGER", "cat").stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().map_err(|x| if x.kind() == std::io::ErrorKind::NotFound { "Git is not installed or not on PATH.".to_string() } else { x.to_string() })?;
    Ok((String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned(), out.status.code()))
}

fn valid_rev(r: &str) -> Res<()> {
    if r.is_empty() || r.starts_with('-') || r.contains(char::is_whitespace) {
        Err(format!("bad revision: {r}"))
    } else {
        Ok(())
    }
}

/// Dry-run merging `theirs` into `ours` (nothing in the repo or working tree is modified), plus the incoming commits and files.
#[tauri::command(async)]
pub fn merge_preview(path: String, ours: String, theirs: String) -> Res<MergePreview> {
    valid_rev(&ours)?;
    valid_rev(&theirs)?;
    let (so, se, code) = raw_git(&path, &["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", &ours, &theirs])?;
    let sim = parse_merge_tree(&so, code, &se);
    let range = format!("{ours}..{theirs}");
    let (lo, _, _) = raw_git(&path, &["log", "--max-count=200", "--format=%H%x1f%h%x1f%an%x1f%s", &range])?;
    let commits: Vec<PreviewCommit> = lo
        .lines()
        .filter_map(|l| {
            let mut f = l.split('\u{1f}');
            Some(PreviewCommit { id: f.next()?.into(), short: f.next()?.into(), author: f.next()?.into(), summary: f.next().unwrap_or("").into() })
        })
        .collect();
    let tri = format!("{ours}...{theirs}");
    let (fo, _, _) = raw_git(&path, &["diff", "--name-status", "-z", &tri])?;
    let mut files = vec![];
    let mut it = fo.split('\0').filter(|s| !s.is_empty());
    while let Some(st) = it.next() {
        let n = if st.starts_with('R') || st.starts_with('C') { it.next(); it.next() } else { it.next() };
        if let Some(n) = n {
            files.push(PreviewFile { path: n.to_string(), status: st.chars().next().unwrap_or('M').to_string() });
        }
    }
    let ff = raw_git(&path, &["merge-base", "--is-ancestor", &ours, &theirs]).map(|r| r.2 == Some(0)).unwrap_or(false);
    Ok(MergePreview { sim, already_merged: commits.is_empty(), fast_forward: ff && !commits.is_empty(), commits, files })
}

/// Push local branch `branch` to `remote_ref` ("origin/main" -> remote origin, branch main). Never forces.
#[tauri::command(async)]
pub fn push_branch(path: String, branch: String, remote_ref: String) -> Res<String> {
    valid_rev(&branch)?;
    let (remote, rb) = remote_ref.split_once('/').ok_or("expected remote/branch")?;
    valid_rev(remote)?;
    valid_rev(rb)?;
    let spec = format!("refs/heads/{branch}:refs/heads/{rb}");
    let (o, er, code) = raw_git(&path, &["push", remote, &spec])?;
    if code == Some(0) { Ok(format!("{o}{er}").trim().to_string()) } else { Err(format!("{o}{er}").trim().to_string()) }
}

// ---------- blobs for image diff ----------

#[derive(Serialize)]
pub struct Blob {
    pub mime: String,
    pub base64: String,
    pub size: usize,
}

pub fn mime_for(file: &str) -> &'static str {
    match file.rsplit('.').next().map(|s| s.to_ascii_lowercase()).as_deref() {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        _ => "application/octet-stream",
    }
}

const MAX_BLOB: usize = 20 * 1024 * 1024;

/// Read a file's content at `rev` as base64. `rev` is "WORKDIR", "INDEX" or any commit-ish. Returns null when absent.
#[tauri::command(async)]
pub fn read_blob(path: String, rev: String, file: String) -> Res<Option<Blob>> {
    safe_rel(&file)?;
    let repo = open(&path)?;
    let bytes: Option<Vec<u8>> = match rev.as_str() {
        "WORKDIR" => std::fs::read(Path::new(&path).join(&file)).ok(),
        "INDEX" => {
            let idx = repo.index().map_err(e)?;
            match idx.get_path(Path::new(&file), 0) {
                Some(ent) => Some(repo.find_blob(ent.id).map_err(e)?.content().to_vec()),
                None => None,
            }
        }
        r => {
            valid_rev(r)?;
            let obj = match repo.revparse_single(r) {
                Ok(o) => o,
                Err(_) => return Ok(None),
            };
            let tree = obj.peel_to_tree().map_err(e)?;
            match tree.get_path(Path::new(&file)) {
                Ok(ent) => Some(repo.find_blob(ent.id()).map_err(e)?.content().to_vec()),
                Err(_) => None,
            }
        }
    };
    Ok(bytes.and_then(|b| {
        if b.len() > MAX_BLOB {
            return None;
        }
        Some(Blob { mime: mime_for(&file).into(), size: b.len(), base64: base64::engine::general_purpose::STANDARD.encode(b) })
    }))
}

// ---------- text diff with options & file editing ----------

/// Unified diff of a working-tree file. `ignore_ws` ignores all whitespace changes (not suitable for hunk staging).
#[tauri::command(async)]
pub fn diff_file_ws(path: String, file: String, staged: bool, ignore_ws: bool) -> Res<String> {
    safe_rel(&file)?;
    let repo = open(&path)?;
    let mut o = DiffOptions::new();
    o.pathspec(&file).include_untracked(true).show_untracked_content(true).ignore_whitespace(ignore_ws);
    let diff = if staged {
        let tree = repo.head().ok().and_then(|h| h.peel_to_tree().ok());
        repo.diff_tree_to_index(tree.as_ref(), None, Some(&mut o)).map_err(e)?
    } else {
        repo.diff_index_to_workdir(None, Some(&mut o)).map_err(e)?
    };
    print_diff(&diff)
}

/// Unified diff of one file in a commit versus its first parent.
#[tauri::command(async)]
pub fn commit_file_diff_ws(path: String, sha: String, file: String, ignore_ws: bool) -> Res<String> {
    safe_rel(&file)?;
    valid_rev(&sha)?;
    let repo = open(&path)?;
    let c = repo.revparse_single(&sha).map_err(e)?.peel_to_commit().map_err(e)?;
    let new = c.tree().map_err(e)?;
    let old = c.parents().next().and_then(|p| p.tree().ok());
    let mut o = DiffOptions::new();
    o.pathspec(&file).ignore_whitespace(ignore_ws);
    let diff = repo.diff_tree_to_tree(old.as_ref(), Some(&new), Some(&mut o)).map_err(e)?;
    print_diff(&diff)
}

fn print_diff(diff: &git2::Diff) -> Res<String> {
    let mut out = String::new();
    diff.print(DiffFormat::Patch, |_, _, l| {
        if matches!(l.origin(), '+' | '-' | ' ') {
            out.push(l.origin());
        }
        out.push_str(&String::from_utf8_lossy(l.content()));
        true
    })
    .map_err(e)?;
    Ok(out)
}

/// Save a working-tree file (and optionally stage it).
#[tauri::command(async)]
pub fn write_text_file(path: String, file: String, content: String, stage: bool) -> Res<()> {
    safe_rel(&file)?;
    let full = Path::new(&path).join(&file);
    std::fs::write(&full, content).map_err(e)?;
    if stage {
        let repo = open(&path)?;
        let mut idx = repo.index().map_err(e)?;
        idx.add_path(Path::new(&file)).map_err(e)?;
        idx.write().map_err(e)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stats_per_commit() {
        let (p, dir) = crate::history::tests::init("stats");
        let a = crate::history::tests::commit_file(&p, &dir, "a.txt", "1\n2\n", "a");
        let b = crate::history::tests::commit_file(&p, &dir, "a.txt", "1\n3\n4\n", "b");
        let s = commit_stats(p, vec![b, a, "nonsense".into()]).unwrap();
        assert_eq!(s.len(), 2);
        assert_eq!((s[0].files, s[0].additions, s[0].deletions), (1, 2, 1));
        assert_eq!((s[1].additions, s[1].deletions), (2, 0), "root commit");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_clean() {
        let s = parse_merge_tree("abc123\0", Some(0), "");
        assert!(s.supported && s.clean && s.conflicts.is_empty());
    }
    #[test]
    fn parses_conflicts_dedup() {
        let s = parse_merge_tree("abc\0a.txt\0b/c.rs\0a.txt\0\0ignored\0", Some(1), "");
        assert!(s.supported && !s.clean);
        assert_eq!(s.conflicts, vec!["a.txt", "b/c.rs"]);
    }
    #[test]
    fn old_git_is_graceful() {
        let s = parse_merge_tree("", Some(129), "error: unknown option `write-tree'");
        assert!(!s.supported);
        assert!(s.note.contains("2.38"));
    }
    #[test]
    fn mimes() {
        assert_eq!(mime_for("a/B.PNG"), "image/png");
        assert_eq!(mime_for("x.svg"), "image/svg+xml");
        assert_eq!(mime_for("x.rs"), "application/octet-stream");
    }
    #[test]
    fn rejects_bad_paths() {
        assert!(safe_rel("../x").is_err());
        assert!(safe_rel("-rf").is_err());
        assert!(safe_rel("a/b.txt").is_ok());
    }
}
