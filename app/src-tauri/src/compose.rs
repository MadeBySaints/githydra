//! Turn the uncommitted changes into several commits, grouped by file.

use crate::cli::{git, Res};
use git2::{Repository, RepositoryState};
use serde::Deserialize;
use std::collections::HashSet;

#[derive(Deserialize)]
pub struct Group {
    pub message: String,
    pub files: Vec<String>,
}

/// Commits each group in order with real `git commit` (so hooks and signing apply).
/// The index is reset first; files not in any group stay uncommitted.
#[tauri::command(async)]
pub fn compose_apply(path: String, groups: Vec<Group>) -> Res<String> {
    let repo = Repository::open(&path).map_err(|x| x.to_string())?;
    if repo.state() != RepositoryState::Clean {
        return Err("Finish the merge, rebase or cherry-pick first".into());
    }
    if repo.index().map_err(|x| x.to_string())?.has_conflicts() {
        return Err("Resolve the conflicts first".into());
    }
    git(&path, &["rev-parse", "--verify", "-q", "HEAD"]).map_err(|_| "Make the first commit by hand, then compose the rest".to_string())?;
    let mut seen = HashSet::new();
    if groups.is_empty() {
        return Err("Nothing to commit".into());
    }
    for g in &groups {
        if g.message.trim().is_empty() {
            return Err("Every commit needs a message".into());
        }
        if g.files.is_empty() {
            return Err(format!("“{}” has no files", g.message.lines().next().unwrap_or("")));
        }
        if !g.files.iter().all(|f| seen.insert(f.as_str())) {
            return Err("A file is in two commits".into());
        }
    }
    git(&path, &["reset", "-q"])?;
    for (i, g) in groups.iter().enumerate() {
        let mut add = vec!["--literal-pathspecs", "add", "-A", "-f", "--"];
        add.extend(g.files.iter().map(String::as_str));
        git(&path, &add)
            .and_then(|_| git(&path, &["commit", "-q", "-m", g.message.trim()]))
            .map_err(|x| format!("Created {i} of {} commits, then failed. The rest is still uncommitted.\n{x}", groups.len()))?;
    }
    Ok(format!("Created {} commit{}", groups.len(), if groups.len() == 1 { "" } else { "s" }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::tests::{commit_file, init};

    fn g(message: &str, files: &[&str]) -> Group {
        Group { message: message.into(), files: files.iter().map(|s| s.to_string()).collect() }
    }

    #[test]
    fn splits_changes_into_commits() {
        let (p, dir) = init("compose");
        commit_file(&p, &dir, "old.txt", "o\n", "start");
        std::fs::write(dir.join("a.txt"), "a\n").unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        std::fs::write(dir.join("left.txt"), "l\n").unwrap();
        std::fs::remove_file(dir.join("old.txt")).unwrap();
        git(&p, &["add", "left.txt"]).unwrap();
        assert!(compose_apply(p.clone(), vec![g("x", &["a.txt"]), g("y", &["a.txt"])]).is_err());
        assert!(compose_apply(p.clone(), vec![g(" ", &["a.txt"])]).is_err());
        compose_apply(p.clone(), vec![g("add a, drop old", &["a.txt", "old.txt"]), g("add b", &["b.txt"])]).unwrap();
        assert_eq!(git(&p, &["log", "--format=%s"]).unwrap(), "add b\nadd a, drop old\nstart");
        assert_eq!(git(&p, &["show", "--name-status", "--format=", "HEAD~1"]).unwrap(), "A\ta.txt\nD\told.txt");
        assert_eq!(git(&p, &["status", "--porcelain"]).unwrap(), "?? left.txt");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
