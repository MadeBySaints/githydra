//! What is happening in each worktree, for people running coding agents side by side. Read-only.
//! Claude Code activity is inferred from the modification time of its session files; their contents are never read.

use crate::cli::{git, Res};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

#[derive(Serialize)]
pub struct AgentTree {
    pub path: String,
    pub branch: String,
    pub changed: usize,
    pub last_summary: String,
    pub last_time: i64,
    /// seconds since Claude Code last wrote to a session for this folder
    pub claude_idle: Option<u64>,
}

/// Claude Code stores sessions in `~/.claude/projects/<folder path with other characters replaced by '-'>`.
fn claude_dir_name(path: &str) -> String {
    let native = if cfg!(windows) { path.replace('/', "\\") } else { path.to_string() };
    native.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

fn claude_idle(projects: &Path, tree: &str) -> Option<u64> {
    let newest = std::fs::read_dir(projects.join(claude_dir_name(tree)))
        .ok()?
        .flatten()
        .filter(|f| f.path().extension().is_some_and(|x| x == "jsonl"))
        .filter_map(|f| f.metadata().ok()?.modified().ok())
        .max()?;
    Some(SystemTime::now().duration_since(newest).map(|d| d.as_secs()).unwrap_or(0))
}

fn scan(path: &str, projects: Option<PathBuf>) -> Res<Vec<AgentTree>> {
    let list = git(path, &["worktree", "list", "--porcelain"])?;
    let mut out: Vec<AgentTree> = vec![];
    for l in list.lines() {
        if let Some(p) = l.strip_prefix("worktree ") {
            out.push(AgentTree { path: p.into(), branch: String::new(), changed: 0, last_summary: String::new(), last_time: 0, claude_idle: None });
        } else if let (Some(b), Some(w)) = (l.strip_prefix("branch "), out.last_mut()) {
            w.branch = b.trim_start_matches("refs/heads/").into();
        }
    }
    for w in &mut out {
        if !Path::new(&w.path).is_dir() {
            continue;
        }
        // --no-optional-locks: never contend with an agent that is running git in that folder
        if let Ok(s) = git(&w.path, &["--no-optional-locks", "status", "--porcelain", "--untracked-files=all"]) {
            w.changed = s.lines().filter(|l| !l.is_empty()).count();
        }
        if let Ok(s) = git(&w.path, &["log", "-1", "--format=%at%x1f%s"]) {
            if let Some((t, m)) = s.split_once('\x1f') {
                w.last_time = t.parse().unwrap_or(0);
                w.last_summary = m.into();
            }
        }
        w.claude_idle = projects.as_deref().and_then(|p| claude_idle(p, &w.path));
    }
    Ok(out)
}

#[tauri::command(async)]
pub fn agent_trees(path: String) -> Res<Vec<AgentTree>> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    scan(&path, home.map(|h| PathBuf::from(h).join(".claude").join("projects")))
}

/// Create a new branch from HEAD in its own folder next to the repository, for a separate task.
#[tauri::command(async)]
pub fn agent_worktree(path: String, branch: String) -> Res<String> {
    crate::ops::valid_ref(&branch)?;
    git(&path, &["check-ref-format", "--branch", &branch]).map_err(|_| format!("Invalid branch name: {branch}"))?;
    let root = PathBuf::from(git(&path, &["rev-parse", "--show-toplevel"])?);
    let slug: String = branch.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect();
    let name = root.file_name().ok_or("bad repository folder")?.to_string_lossy().to_string();
    let dir = root.with_file_name(format!("{name}-{slug}"));
    if dir.exists() {
        return Err(format!("{} already exists", dir.display()));
    }
    let dir = dir.to_string_lossy().to_string();
    git(&path, &["worktree", "add", "-b", &branch, &dir])?;
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::tests::{commit_file, init};

    #[test]
    fn reports_each_worktree_and_claude_activity() {
        let (p, dir) = init("agents");
        commit_file(&p, &dir, "a.txt", "a\n", "start");
        let other = agent_worktree(p.clone(), "task/one".into()).unwrap();
        std::fs::write(Path::new(&other).join("new.txt"), "x").unwrap();
        let projects = std::env::temp_dir().join(format!("githydra-claude-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&projects);
        let listed = scan(&p, None).unwrap();
        let session = projects.join(claude_dir_name(&listed[1].path));
        std::fs::create_dir_all(&session).unwrap();
        std::fs::write(session.join("s.jsonl"), "{}").unwrap();
        let t = scan(&p, Some(projects.clone())).unwrap();
        assert_eq!(t.len(), 2);
        assert_eq!((t[1].branch.as_str(), t[1].changed, t[1].last_summary.as_str()), ("task/one", 1, "start"));
        assert!(t[0].claude_idle.is_none() && t[1].claude_idle.unwrap() < 60);
        assert!(agent_worktree(p.clone(), "bad..name".into()).is_err());
        for d in [other, p, projects.to_string_lossy().to_string()] {
            let _ = std::fs::remove_dir_all(d);
        }
    }

    #[test]
    fn claude_folder_names() {
        let p = if cfg!(windows) { "C:/Users/me/My Repo" } else { "/home/me/My Repo" };
        let want = if cfg!(windows) { "C--Users-me-My-Repo" } else { "-home-me-My-Repo" };
        assert_eq!(claude_dir_name(p), want);
    }
}
