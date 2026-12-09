//! Githydra backend. Local repo work uses libgit2 (`git2`, no network features);
//! clone/fetch/push will shell out to the system `git` so credentials, SSH keys and proxies just work.

mod cli;
mod graph;
mod history;
mod ops;
mod provider;
mod remotes;
mod setup;
mod hosting;
mod features;
mod viewx;
mod trackers;
mod editors;
mod mcp;
mod ai;
mod agents;
mod cloud;
mod compose;
mod share;

use git2::{BranchType, DiffFormat, DiffOptions, ErrorCode, Repository, Status, StatusOptions};
use serde::Serialize;
use std::path::Path;

type Res<T> = Result<T, String>;
fn e<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}
fn open(path: &str) -> Res<Repository> {
    Repository::open(path).map_err(|x| format!("Not a git repository: {path} ({x})"))
}

#[derive(Serialize)]
struct Branch {
    name: String,
    current: bool,
    upstream: Option<String>,
    ahead: usize,
    behind: usize,
}

#[derive(Serialize)]
struct RepoInfo {
    path: String,
    name: String,
    head: Option<String>,
    detached: bool,
    local: Vec<Branch>,
    remotes: Vec<String>,
    tags: Vec<String>,
    stashes: Vec<String>,
    state: &'static str,
}

#[derive(Serialize)]
struct FileChange {
    path: String,
    staged: Option<char>,
    unstaged: Option<char>,
}

#[tauri::command(async)]
fn open_repo(path: String) -> Res<RepoInfo> {
    let mut repo = open(&path)?;
    let workdir = repo.workdir().unwrap_or(repo.path()).to_path_buf();
    let name = workdir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());
    let (head, detached) = match repo.head() {
        Ok(h) => (h.shorthand().map(String::from), repo.head_detached().unwrap_or(false)),
        Err(x) if x.code() == ErrorCode::UnbornBranch => {
            let r = repo.find_reference("HEAD").map_err(e)?;
            (r.symbolic_target().map(|t| t.trim_start_matches("refs/heads/").to_string()), false)
        }
        Err(x) => return Err(e(x)),
    };
    let mut local = vec![];
    for b in repo.branches(Some(BranchType::Local)).map_err(e)? {
        let (b, _) = b.map_err(e)?;
        let name = b.name().map_err(e)?.unwrap_or("?").to_string();
        let up = b.upstream().ok();
        let (ahead, behind) = match (&up, b.get().target()) {
            (Some(u), Some(l)) => u
                .get()
                .target()
                .and_then(|r| repo.graph_ahead_behind(l, r).ok())
                .unwrap_or((0, 0)),
            _ => (0, 0),
        };
        local.push(Branch {
            current: b.is_head(),
            upstream: up.and_then(|u| u.name().ok().flatten().map(String::from)),
            name,
            ahead,
            behind,
        });
    }
    let mut remotes = vec![];
    for b in repo.branches(Some(BranchType::Remote)).map_err(e)? {
        let (b, _) = b.map_err(e)?;
        if let Some(n) = b.name().map_err(e)? {
            if !n.ends_with("/HEAD") {
                remotes.push(n.to_string());
            }
        }
    }
    let tags = repo.tag_names(None).map_err(e)?.iter().flatten().map(String::from).collect();
    let mut stashes = vec![];
    repo.stash_foreach(|_, msg, _| {
        stashes.push(msg.to_string());
        true
    })
    .map_err(e)?;
    use git2::RepositoryState::*;
    let state = match repo.state() {
        Clean => "none",
        Merge => "merge",
        CherryPick | CherryPickSequence => "cherry-pick",
        Revert | RevertSequence => "revert",
        _ => "rebase",
    };
    Ok(RepoInfo { path, name, head, detached, local, remotes, tags, stashes, state })
}

#[tauri::command(async)]
fn commit_log(path: String, limit: usize) -> Res<Vec<graph::CommitRow>> {
    graph::log(&open(&path)?, limit.min(20_000))
}

#[tauri::command(async)]
fn status(path: String) -> Res<Vec<FileChange>> {
    let repo = open(&path)?;
    let mut o = StatusOptions::new();
    o.include_untracked(true).recurse_untracked_dirs(true).renames_head_to_index(false);
    let st = repo.statuses(Some(&mut o)).map_err(e)?;
    let mut out = vec![];
    for s in st.iter() {
        let f = s.status();
        let staged = if f.contains(Status::INDEX_NEW) {
            Some('A')
        } else if f.contains(Status::INDEX_MODIFIED) || f.contains(Status::INDEX_TYPECHANGE) {
            Some('M')
        } else if f.contains(Status::INDEX_DELETED) {
            Some('D')
        } else if f.contains(Status::INDEX_RENAMED) {
            Some('R')
        } else {
            None
        };
        let unstaged = if f.contains(Status::WT_NEW) {
            Some('A')
        } else if f.contains(Status::WT_MODIFIED) || f.contains(Status::WT_TYPECHANGE) {
            Some('M')
        } else if f.contains(Status::WT_DELETED) {
            Some('D')
        } else if f.contains(Status::CONFLICTED) {
            Some('!')
        } else {
            None
        };
        if staged.is_some() || unstaged.is_some() {
            out.push(FileChange { path: s.path().unwrap_or("?").to_string(), staged, unstaged });
        }
    }
    Ok(out)
}

#[tauri::command(async)]
fn stage(path: String, files: Vec<String>) -> Res<()> {
    let repo = open(&path)?;
    let work = repo.workdir().ok_or("bare repository")?.to_path_buf();
    let mut idx = repo.index().map_err(e)?;
    for f in files {
        if work.join(&f).exists() {
            idx.add_path(Path::new(&f)).map_err(e)?;
        } else {
            idx.remove_path(Path::new(&f)).map_err(e)?;
        }
    }
    idx.write().map_err(e)
}

#[tauri::command(async)]
fn unstage(path: String, files: Vec<String>) -> Res<()> {
    let repo = open(&path)?;
    match repo.head().and_then(|h| h.peel_to_commit()) {
        Ok(c) => repo.reset_default(Some(c.as_object()), files.iter()).map_err(e),
        Err(_) => {
            let mut idx = repo.index().map_err(e)?;
            for f in files {
                idx.remove_path(Path::new(&f)).map_err(e)?;
            }
            idx.write().map_err(e)
        }
    }
}

#[tauri::command(async)]
fn commit(path: String, message: String) -> Res<String> {
    if message.trim().is_empty() {
        return Err("Commit message is empty".into());
    }
    let repo = open(&path)?;
    let sig = repo.signature().map_err(|_| "Set user.name and user.email first (git config)".to_string())?;
    let mut idx = repo.index().map_err(e)?;
    let tree = repo.find_tree(idx.write_tree().map_err(e)?).map_err(e)?;
    let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    if let Some(p) = &parent {
        if p.tree_id() == tree.id() {
            return Err("Nothing staged to commit".into());
        }
    } else if tree.is_empty() {
        return Err("Nothing staged to commit".into());
    }
    let parents: Vec<&git2::Commit> = parent.iter().collect();
    let id = repo.commit(Some("HEAD"), &sig, &sig, &message, &tree, &parents).map_err(e)?;
    Ok(id.to_string())
}

#[tauri::command(async)]
fn diff_file(path: String, file: String, staged: bool) -> Res<String> {
    let repo = open(&path)?;
    let mut o = DiffOptions::new();
    o.pathspec(&file).include_untracked(true).show_untracked_content(true);
    let diff = if staged {
        let tree = repo.head().ok().and_then(|h| h.peel_to_tree().ok());
        repo.diff_tree_to_index(tree.as_ref(), None, Some(&mut o)).map_err(e)?
    } else {
        repo.diff_index_to_workdir(None, Some(&mut o)).map_err(e)?
    };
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // `githydra mcp`: stdio MCP server, no window.
    if mcp::run_if_requested() {
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(desktop)]
            {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
                app.handle().plugin(tauri_plugin_process::init())?;
            }
            let _ = app;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_repo, commit_log, status, stage, unstage, commit, diff_file,
            ops::checkout, ops::create_branch, ops::delete_branch, ops::rename_branch, ops::merge, ops::rebase,
            ops::rebase_interactive, ops::op_continue, ops::op_abort, ops::op_skip, ops::cherry_pick, ops::revert_commit,
            ops::reset, ops::stash_push, ops::stash_apply, ops::stash_drop, ops::tag_create, ops::tag_delete,
            ops::fetch, ops::pull, ops::push, ops::clone_repo, ops::init_repo, ops::remote_add, ops::remote_remove,
            ops::discard, ops::amend, ops::apply_patch, ops::read_file, ops::write_resolution, ops::resolve_side,
            ops::commit_detail, ops::commit_file_diff, ops::blame, ops::file_history, ops::reflog,
            ops::submodules, ops::submodule_add, ops::submodule_update, ops::submodule_sync, ops::submodule_remove, ops::worktrees, ops::worktree_add, ops::worktree_remove,
            ops::lfs_files, ops::lfs_track, ops::terminal_run,
            remotes::remote_list, remotes::tag_push, remotes::remote_ref_delete, remotes::remote_set_url, remotes::remote_rename, remotes::push_to, remotes::set_upstream, remotes::auto_fetch, remotes::refs_stamp,
            setup::identity_get, setup::identity_set, setup::ssh_keys, setup::ssh_generate, setup::sparse_get, setup::sparse_set,
            agents::agent_trees, agents::agent_worktree,
            cloud::cloud_detect, cloud::cloud_list, cloud::cloud_delete, cloud::cloud_patch_save, cloud::cloud_patch_read, cloud::cloud_backup, cloud::cloud_restore, cloud::cloud_settings_write, cloud::cloud_settings_read,
            history::search_history, history::compare, history::compare_file, history::rebase_range, history::apply_commits, history::restore_file,
            hosting::hosting_info, hosting::hosting_set_kind, hosting::hosting_whoami, hosting::hosting_open_url,
            hosting::pr_list, hosting::pr_get, hosting::pr_comments, hosting::pr_reviews, hosting::pr_create,
            hosting::pr_comment, hosting::pr_review, hosting::pr_merge, hosting::pr_close,
            hosting::issue_list, hosting::issue_get, hosting::issue_comments, hosting::issue_create,
            hosting::issue_comment, hosting::issue_close,
            hosting::ci_status, hosting::oauth_start, hosting::oauth_poll, hosting::list_repos_x, hosting::launchpad,
            features::signing_get, features::signing_set, features::commit_ext, features::commit_signature,
            features::flow_config, features::flow_init, features::flow_start, features::flow_finish, features::flow_branches,
            features::bisect_status, features::bisect_start, features::bisect_mark, features::bisect_reset,
            features::hooks_list, features::hook_read, features::hook_write, features::hook_set_enabled, features::hook_delete,
            features::clean_preview, features::clean_run, features::gitignore_read, features::gitignore_write, features::gitignore_add,
            features::items_list, features::items_save, features::items_delete, features::commit_template_get,
            features::note_get, features::note_set, features::note_delete, features::notes_list,
            features::patch_create, features::patch_save, features::patch_apply, features::patch_apply_text,
            viewx::commit_log_page, viewx::commit_stats, viewx::merge_preview, viewx::push_branch, viewx::read_blob,
            viewx::diff_file_ws, viewx::commit_file_diff_ws, viewx::write_text_file,
            trackers::tracker_connect, trackers::tracker_test, trackers::tracker_has, trackers::tracker_disconnect,
            trackers::tracker_my_issues, trackers::tracker_search, trackers::tracker_get, trackers::tracker_transitions,
            trackers::tracker_transition, trackers::tracker_comment,
            editors::editors_detect, editors::editor_open, editors::editor_test,
            mcp::mcp_exe_path, mcp::mcp_tools,
            ai::ai_key_set, ai::ai_key_has, ai::ai_key_delete, ai::ai_test, ai::ai_commit_message, ai::ai_explain_commit, ai::ai_pr_text, ai::ai_compose, ai::ai_conflict, compose::compose_apply, share::share_create, share::share_save, share::share_apply,
            provider::token_set, provider::token_has, provider::token_delete, provider::list_repos
        ])
        .run(tauri::generate_context!())
        .expect("error while running Githydra");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stage_commit_diff_roundtrip() {
        let dir = std::env::temp_dir().join(format!("githydra-rt-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let repo = Repository::init(&dir).unwrap();
        repo.config().unwrap().set_str("user.name", "T").unwrap();
        repo.config().unwrap().set_str("user.email", "t@t").unwrap();
        let p = dir.to_string_lossy().to_string();

        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        let st = status(p.clone()).unwrap();
        assert_eq!((st[0].staged, st[0].unstaged), (None, Some('A')), "untracked shows as unstaged add");
        assert!(commit(p.clone(), "x".into()).is_err(), "nothing staged");

        stage(p.clone(), vec!["a.txt".into()]).unwrap();
        assert_eq!(status(p.clone()).unwrap()[0].staged, Some('A'));
        unstage(p.clone(), vec!["a.txt".into()]).unwrap();
        assert_eq!(status(p.clone()).unwrap()[0].staged, None);
        stage(p.clone(), vec!["a.txt".into()]).unwrap();
        commit(p.clone(), "first".into()).unwrap();
        assert!(status(p.clone()).unwrap().is_empty());

        std::fs::write(dir.join("a.txt"), "one\ntwo\n").unwrap();
        let d = diff_file(p.clone(), "a.txt".into(), false).unwrap();
        assert!(d.contains("+two"), "diff shows added line: {d}");
        stage(p.clone(), vec!["a.txt".into()]).unwrap();
        assert!(diff_file(p.clone(), "a.txt".into(), true).unwrap().contains("+two"));
        commit(p.clone(), "second".into()).unwrap();

        let info = open_repo(p.clone()).unwrap();
        assert_eq!(info.local.len(), 1);
        assert_eq!(commit_log(p.clone(), 10).unwrap().len(), 2);
        std::fs::remove_file(dir.join("a.txt")).unwrap();
        assert_eq!(status(p.clone()).unwrap()[0].unstaged, Some('D'));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
