//! History tools: whole-history search, comparing, acting on several commits, restoring files.

use crate::cli::{git, Res};
use crate::graph::CommitRow;
use crate::ops::valid_ref;
use serde::Serialize;

#[derive(Serialize)]
pub struct DiffFile {
    pub path: String,
    pub additions: usize,
    pub deletions: usize,
}

#[derive(Serialize)]
pub struct Comparison {
    /// commits reachable from `a` but not `b`
    pub only_a: Vec<CommitRow>,
    pub only_b: Vec<CommitRow>,
    /// changes going from `a` to `b`
    pub files: Vec<DiffFile>,
}

/// Resolve a branch, tag or sha to a commit id so later commands only see hex.
pub(crate) fn commit_id(path: &str, rev: &str) -> Res<String> {
    valid_ref(rev)?;
    git(path, &["rev-parse", "--verify", "-q", &format!("{rev}^{{commit}}")]).map_err(|_| format!("No such commit: {rev}"))
}

fn log_range(path: &str, range: &str) -> Res<Vec<CommitRow>> {
    Ok(rows(&git(path, &["log", ROW_FORMAT, "-n", "500", range, "--"])?))
}

#[tauri::command(async)]
pub fn compare(path: String, a: String, b: String) -> Res<Comparison> {
    let (a, b) = (commit_id(&path, &a)?, commit_id(&path, &b)?);
    let stat = git(&path, &["diff", "--numstat", "--no-renames", "-z", &a, &b, "--"])?;
    let files = stat
        .split('\0')
        .filter_map(|l| {
            let mut p = l.splitn(3, '\t');
            let add = p.next()?;
            let del = p.next()?;
            // binary files report "-"
            Some(DiffFile { additions: add.trim().parse().unwrap_or(0), deletions: del.parse().unwrap_or(0), path: p.next()?.to_string() })
        })
        .collect();
    Ok(Comparison { only_a: log_range(&path, &format!("{b}..{a}"))?, only_b: log_range(&path, &format!("{a}..{b}"))?, files })
}

#[tauri::command(async)]
pub fn compare_file(path: String, a: String, b: String, file: String) -> Res<String> {
    let (a, b) = (commit_id(&path, &a)?, commit_id(&path, &b)?);
    git(&path, &["--literal-pathspecs", "diff", "--no-renames", "--no-color", "--no-ext-diff", &a, &b, "--", &file])
}

pub const SEARCH_LIMIT: usize = 500;

const ROW_FORMAT: &str = "--format=%H%x1f%an%x1f%at%x1f%s";

/// Parse `ROW_FORMAT` lines into rows without graph lines.
pub(crate) fn rows(out: &str) -> Vec<CommitRow> {
    out.lines()
        .filter_map(|l| {
            let mut p = l.splitn(4, '\x1f');
            let id = p.next().filter(|s| s.len() >= 40)?.to_string();
            let author = p.next()?.to_string();
            let time = p.next()?.parse().ok()?;
            let summary = p.next().unwrap_or("").to_string();
            Some(CommitRow { short: id[..7].to_string(), id, summary, author, time, refs: vec![], lane: 0, pass: vec![], merge_in: vec![], from_above: false, to_parents: vec![] })
        })
        .collect()
}

fn escape_glob(q: &str) -> String {
    q.chars().flat_map(|c| if matches!(c, '*' | '?' | '[' | '\\') { vec!['\\', c] } else { vec![c] }).collect()
}

/// Search all branches, remotes and tags. `mode`: message | author | file (name contains) | content (text added or removed).
#[tauri::command(async)]
pub fn search_history(path: String, query: String, mode: String) -> Res<Vec<CommitRow>> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(vec![]);
    }
    let limit = SEARCH_LIMIT.to_string();
    let mut args: Vec<String> = ["log", "--branches", "--tags", "--remotes", "HEAD", ROW_FORMAT, "-n", &limit].iter().map(|s| s.to_string()).collect();
    let mut spec = None;
    match mode.as_str() {
        "message" => args.extend(["-i".into(), "-F".into(), format!("--grep={q}")]),
        "author" => args.extend(["-i".into(), "-F".into(), format!("--author={q}")]),
        "content" => args.push(format!("-S{q}")),
        "file" => spec = Some(format!(":(icase)*{}*", escape_glob(q))),
        _ => return Err("Unknown search mode".into()),
    }
    args.push("--".into());
    args.extend(spec);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    Ok(rows(&git(&path, &refs)?))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn init(name: &str) -> (String, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("githydra-hs-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.to_string_lossy().to_string();
        git(&p, &["init", "-q", "-b", "main"]).unwrap();
        git(&p, &["config", "user.name", "Tess"]).unwrap();
        git(&p, &["config", "user.email", "t@t"]).unwrap();
        git(&p, &["config", "core.autocrlf", "false"]).unwrap();
        (p, dir)
    }
    pub(crate) fn commit_file(p: &str, dir: &std::path::Path, f: &str, body: &str, msg: &str) -> String {
        std::fs::write(dir.join(f), body).unwrap();
        git(p, &["add", "-A"]).unwrap();
        git(p, &["commit", "-q", "-m", msg]).unwrap();
        git(p, &["rev-parse", "HEAD"]).unwrap()
    }

    #[test]
    fn compare_two_branches() {
        let (p, dir) = init("compare");
        commit_file(&p, &dir, "a.txt", "1\n", "base");
        git(&p, &["checkout", "-q", "-b", "feat"]).unwrap();
        commit_file(&p, &dir, "b.txt", "new\n", "feat work");
        git(&p, &["checkout", "-q", "main"]).unwrap();
        commit_file(&p, &dir, "a.txt", "2\n", "main work");
        let c = compare(p.clone(), "main".into(), "feat".into()).unwrap();
        assert_eq!((c.only_a[0].summary.as_str(), c.only_b[0].summary.as_str()), ("main work", "feat work"));
        let names: Vec<&str> = c.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(names, ["a.txt", "b.txt"]);
        assert!(compare_file(p.clone(), "main".into(), "feat".into(), "b.txt".into()).unwrap().contains("+new"));
        assert!(compare(p.clone(), "main".into(), "missing".into()).is_err());
        assert!(compare(p, "--all".into(), "main".into()).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn search_by_message_author_file_and_content() {
        let (p, dir) = init("search");
        commit_file(&p, &dir, "Readme.md", "hello\n", "Add readme [v1]");
        commit_file(&p, &dir, "main.rs", "fn needle() {}\n", "code");
        git(&p, &["checkout", "-q", "-b", "side"]).unwrap();
        commit_file(&p, &dir, "side.txt", "x\n", "side work");
        git(&p, &["checkout", "-q", "main"]).unwrap();
        let find = |q: &str, m: &str| search_history(p.clone(), q.into(), m.into()).unwrap().into_iter().map(|r| r.summary).collect::<Vec<_>>();
        assert_eq!(find("[v1]", "message"), ["Add readme [v1]"]);
        assert_eq!(find("SIDE", "message"), ["side work"], "other branches are searched");
        assert_eq!(find("tess", "author").len(), 3);
        assert_eq!(find("readme", "file"), ["Add readme [v1]"]);
        assert_eq!(find("needle", "content"), ["code"]);
        assert!(find("--all", "message").is_empty());
        assert!(search_history(p.clone(), "x".into(), "nope".into()).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
