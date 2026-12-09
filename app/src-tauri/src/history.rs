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

/// The commits an interactive rebase onto `base` would replay, newest first. Merges are refused.
#[tauri::command(async)]
pub fn rebase_range(path: String, base: String) -> Res<Vec<CommitRow>> {
    let base = commit_id(&path, &base)?;
    git(&path, &["merge-base", "--is-ancestor", &base, "HEAD"]).map_err(|_| "Pick a commit that is part of the current branch".to_string())?;
    let range = format!("{base}..HEAD");
    if !git(&path, &["rev-list", "--merges", "-n", "1", &range])?.is_empty() {
        return Err("Interactive rebase over merge commits is not supported".into());
    }
    let list = log_range(&path, &range)?;
    if list.is_empty() {
        return Err("There are no commits above that one".into());
    }
    if list.len() >= 500 {
        return Err("Too many commits for an interactive rebase (limit 499)".into());
    }
    Ok(list)
}

/// Cherry-pick (oldest first) or revert (newest first) several commits, in the order given.
#[tauri::command(async)]
pub fn apply_commits(path: String, shas: Vec<String>, revert: bool) -> Res<String> {
    if shas.is_empty() {
        return Err("No commits selected".into());
    }
    let ids = shas.iter().map(|s| commit_id(&path, s)).collect::<Res<Vec<_>>>()?;
    let mut args = if revert { vec!["revert", "--no-edit"] } else { vec!["cherry-pick"] };
    args.extend(ids.iter().map(String::as_str));
    git(&path, &args)
}

/// Put one file in the working tree back to how it was at `sha` (or just before it). The index is left alone.
#[tauri::command(async)]
pub fn restore_file(path: String, sha: String, file: String, before: bool) -> Res<()> {
    let mut id = commit_id(&path, &sha)?;
    if before {
        id = commit_id(&path, &format!("{id}^")).map_err(|_| "This is the first commit; there is nothing before it".to_string())?;
    }
    let source = format!("--source={id}");
    git(&path, &["--literal-pathspecs", "restore", &source, "--worktree", "--", &file]).map(|_| ())
}

#[tauri::command(async)]
pub fn compare_file(path: String, a: String, b: String, file: String) -> Res<String> {
    let (a, b) = (commit_id(&path, &a)?, commit_id(&path, &b)?);
    git(&path, &["--literal-pathspecs", "diff", "--no-renames", "--no-color", "--no-ext-diff", &a, &b, "--", &file])
}

pub const SEARCH_LIMIT: usize = 500;

const ROW_FORMAT: &str = "--format=%H%x1f%an%x1f%at%x1f%P%x1f%s";

/// Parse `ROW_FORMAT` lines into rows without graph lines.
pub(crate) fn rows(out: &str) -> Vec<CommitRow> {
    out.lines()
        .filter_map(|l| {
            // The subject comes last, so a subject containing the separator cannot split a row.
            let mut p = l.splitn(5, '\x1f');
            let id = p.next().filter(|s| s.len() >= 40)?.to_string();
            let author = p.next()?.to_string();
            let time = p.next()?.parse().ok()?;
            let parents = p.next().unwrap_or("").split_whitespace().map(String::from).collect();
            let summary = p.next().unwrap_or("").to_string();
            Some(CommitRow { short: id[..7].to_string(), id, summary, body: String::new(), author, time, refs: vec![], lane: 0, pass: vec![], merge_in: vec![], from_above: false, to_parents: vec![], parents })
        })
        .collect()
}

fn escape_glob(q: &str) -> String {
    q.chars().flat_map(|c| if matches!(c, '*' | '?' | '[' | '\\') { vec!['\\', c] } else { vec![c] }).collect()
}

/// Search all branches, remotes and tags. `mode`: message | author | file (name contains) | content (text added or removed).
/// `regex` switches message/author/content from a literal string to a POSIX extended regex.
/// `filter` narrows any mode except `file` to paths matching it (case-insensitive substring).
#[tauri::command(async)]
pub fn search_history(path: String, query: String, mode: String, regex: Option<bool>, filter: Option<String>) -> Res<Vec<CommitRow>> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(vec![]);
    }
    // A pattern beginning with `-` would be read as an option by git.
    if q.starts_with('-') {
        return Err("A search cannot start with -".into());
    }
    let rx = regex.unwrap_or(false);
    let limit = SEARCH_LIMIT.to_string();
    let mut args: Vec<String> = ["log", "--branches", "--tags", "--remotes", "HEAD", ROW_FORMAT, "-n", &limit].iter().map(|s| s.to_string()).collect();
    let mut spec: Vec<String> = vec![];
    match mode.as_str() {
        "message" => {
            args.push("-i".into());
            args.push(if rx { "-E".into() } else { "-F".into() });
            args.push(format!("--grep={q}"));
        }
        "author" => {
            args.push("-i".into());
            args.push(if rx { "-E".into() } else { "-F".into() });
            args.push(format!("--author={q}"));
        }
        "content" => {
            if rx {
                args.push("-E".into());
            }
            args.push(format!("-S{q}"));
        }
        "file" => spec.push(format!(":(icase)*{}*", escape_glob(q))),
        _ => return Err("Unknown search mode".into()),
    }
    if mode != "file" {
        if let Some(f) = filter.map(|f| f.trim().to_string()).filter(|f| !f.is_empty()) {
            if f.starts_with('-') || f.contains("..") {
                return Err("Enter a path inside the repository".into());
            }
            // Without `glob` magic, `*` matches across `/`, so a bare substring finds a file
            // inside a directory as well as one at the root.
            spec.push(format!(":(icase)*{}*", escape_glob(&f)));
        }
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
    fn range_and_applying_several_commits() {
        let (p, dir) = init("many");
        let base = commit_file(&p, &dir, "base.txt", "0\n", "base");
        git(&p, &["checkout", "-q", "-b", "feat"]).unwrap();
        let one = commit_file(&p, &dir, "one.txt", "1\n", "one");
        let two = commit_file(&p, &dir, "two.txt", "2\n", "two");
        git(&p, &["checkout", "-q", "main"]).unwrap();
        assert!(rebase_range(p.clone(), one.clone()).is_err(), "not on this branch");
        apply_commits(p.clone(), vec![one, two], false).unwrap();
        let r = rebase_range(p.clone(), base.clone()).unwrap();
        assert_eq!(r.iter().map(|c| c.summary.as_str()).collect::<Vec<_>>(), ["two", "one"]);
        apply_commits(p.clone(), r.iter().map(|c| c.id.clone()).collect(), true).unwrap();
        assert!(!dir.join("one.txt").exists() && !dir.join("two.txt").exists());
        git(&p, &["checkout", "-q", "-b", "other", &base]).unwrap();
        commit_file(&p, &dir, "other.txt", "o
", "other");
        git(&p, &["checkout", "-q", "main"]).unwrap();
        git(&p, &["merge", "-q", "--no-ff", "--no-edit", "other"]).unwrap();
        assert!(rebase_range(p.clone(), base).unwrap_err().contains("merge"));
        assert!(apply_commits(p, vec![], false).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn restore_a_file_from_history() {
        let (p, dir) = init("restore");
        let first = commit_file(&p, &dir, "a.txt", "old\n", "first");
        let second = commit_file(&p, &dir, "a.txt", "new\n", "second");
        let read = || std::fs::read_to_string(dir.join("a.txt")).unwrap();
        restore_file(p.clone(), second.clone(), "a.txt".into(), true).unwrap();
        assert_eq!(read(), "old\n");
        restore_file(p.clone(), second, "a.txt".into(), false).unwrap();
        assert_eq!(read(), "new\n");
        restore_file(p.clone(), first.clone(), "a.txt".into(), false).unwrap();
        assert_eq!(read(), "old\n");
        assert!(git(&p, &["diff", "--cached", "--name-only"]).unwrap().is_empty(), "index untouched");
        assert!(restore_file(p.clone(), first.clone(), "a.txt".into(), true).is_err());
        assert!(restore_file(p, first, "nope.txt".into(), false).is_err());
        let _ = std::fs::remove_dir_all(&dir);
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
        let find = |q: &str, m: &str| search_history(p.clone(), q.into(), m.into(), None, None).unwrap().into_iter().map(|r| r.summary).collect::<Vec<_>>();
        assert_eq!(find("[v1]", "message"), ["Add readme [v1]"]);
        assert_eq!(find("SIDE", "message"), ["side work"], "other branches are searched");
        assert_eq!(find("tess", "author").len(), 3);
        assert_eq!(find("readme", "file"), ["Add readme [v1]"]);
        assert_eq!(find("needle", "content"), ["code"]);
        // A query that looks like an option is refused rather than passed to git.
        assert!(search_history(p.clone(), "--all".into(), "message".into(), None, None).is_err());
        assert!(search_history(p.clone(), "x".into(), "nope".into(), None, None).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn search_regex_and_path_filter() {
        let (p, dir) = init("searchrx");
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::create_dir_all(dir.join("docs")).unwrap();
        commit_file(&p, &dir, "src/main.rs", "fn main() {}\n", "fix #12 in code");
        commit_file(&p, &dir, "docs/readme.md", "text\n", "fix docs");
        let run = |q: &str, rx: bool, f: Option<&str>| {
            search_history(p.clone(), q.into(), "message".into(), Some(rx), f.map(str::to_string)).unwrap().into_iter().map(|r| r.summary).collect::<Vec<_>>()
        };
        assert_eq!(run("fix", false, None).len(), 2);
        // A regex can anchor and use classes; a fixed search cannot.
        assert_eq!(run("^fix #[0-9]+ in", true, None), ["fix #12 in code"]);
        assert_eq!(run("fix #[0-9]+", false, None).len(), 0);
        // The path filter narrows to a directory, and a path that escapes is refused.
        assert_eq!(run("^fix", true, Some("src/")), ["fix #12 in code"]);
        assert_eq!(run("^fix", true, Some("docs")), ["fix docs"]);
        assert!(search_history(p, "^fix".into(), "message".into(), Some(true), Some("..".into())).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
