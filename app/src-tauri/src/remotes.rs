//! Remotes: listing, publishing tags, cleanup and tracking. Network calls go through system git.

use crate::cli::{git, run, Res};
use crate::ops::{valid_ref, with_auth};
use git2::Repository;
use serde::Serialize;

#[derive(Serialize, Debug)]
pub struct Remote {
    pub name: String,
    pub url: String,
}

#[tauri::command(async)]
pub fn remote_list(path: String) -> Res<Vec<Remote>> {
    let r = Repository::open(&path).map_err(|x| x.to_string())?;
    let names = r.remotes().map_err(|x| x.to_string())?;
    Ok(names
        .iter()
        .flatten()
        .map(|n| Remote { name: n.to_string(), url: r.find_remote(n).ok().and_then(|m| m.url().map(String::from)).unwrap_or_default() })
        .collect())
}

/// Only a configured remote name is accepted, never a URL.
pub(crate) fn known(path: &str, remote: &str) -> Res<()> {
    if remote_list(path.to_string())?.iter().any(|r| r.name == remote) {
        Ok(())
    } else {
        Err(format!("No remote named {remote}"))
    }
}

/// Run a network git command against `remote`, with that remote's saved token.
pub(crate) fn net(path: &str, remote: &str, args: &[&str]) -> Res<String> {
    known(path, remote)?;
    run(path, with_auth(path, remote, args), None, vec![])
}

/// Push one tag, or every tag when `tag` is empty. Never forces.
#[tauri::command(async)]
pub fn tag_push(path: String, remote: String, tag: Option<String>) -> Res<String> {
    match tag {
        Some(t) => {
            valid_ref(&t)?;
            let spec = format!("refs/tags/{t}");
            net(&path, &remote, &["push", &remote, &spec])
        }
        None => net(&path, &remote, &["push", &remote, "--tags"]),
    }
}

/// The remote the current branch tracks, if any (`.` means a local upstream and is ignored).
pub(crate) fn upstream_remote(path: &str) -> Option<String> {
    let head = git(path, &["symbolic-ref", "--short", "-q", "HEAD"]).ok()?;
    git(path, &["config", "--get", &format!("branch.{head}.remote")]).ok().filter(|r| r != ".")
}

/// The remote to use when nothing says otherwise: upstream, else `origin`, else the first one.
pub(crate) fn default_remote(path: &str) -> Res<String> {
    if let Some(r) = upstream_remote(path) {
        return Ok(r);
    }
    let all = remote_list(path.to_string())?;
    all.iter().find(|r| r.name == "origin").or(all.first()).map(|r| r.name.clone()).ok_or_else(|| "This repository has no remote. Add one first.".into())
}

/// Fetch one remote, or every remote. One failing remote does not stop the others.
pub(crate) fn fetch_remotes(path: &str, only: Option<String>) -> Res<String> {
    let names: Vec<String> = match only {
        Some(r) => vec![r],
        None => remote_list(path.to_string())?.into_iter().map(|r| r.name).collect(),
    };
    if names.is_empty() {
        return Err("This repository has no remote. Add one first.".into());
    }
    let (mut out, mut failed) = (vec![], vec![]);
    for n in &names {
        match net(path, n, &["fetch", "--prune", "--tags", n]) {
            Ok(o) if !o.is_empty() => out.push(o),
            Ok(_) => {}
            Err(x) => failed.push(format!("{n}: {x}")),
        }
    }
    if failed.is_empty() {
        Ok(out.join("\n"))
    } else {
        Err(failed.join("\n"))
    }
}

/// Background fetch of every remote. Never opens a credential or passphrase prompt; it fails instead.
#[tauri::command(async)]
pub fn auto_fetch(path: String) -> Res<()> {
    let mut failed = vec![];
    for r in remote_list(path.clone())? {
        let env = vec![("GCM_INTERACTIVE".to_string(), "never".to_string()), ("SSH_ASKPASS_REQUIRE".to_string(), "never".to_string())];
        if let Err(x) = run(&path, with_auth(&path, &r.name, &["fetch", "--prune", "--tags", &r.name]), None, env) {
            failed.push(format!("{}: {x}", r.name));
        }
    }
    if failed.is_empty() {
        Ok(())
    } else {
        Err(failed.join("\n"))
    }
}

/// A cheap fingerprint of HEAD, all refs and the in-progress state, so the UI can notice changes made elsewhere.
#[tauri::command(async)]
pub fn refs_stamp(path: String) -> Res<String> {
    use std::hash::{Hash, Hasher};
    let r = Repository::open(&path).map_err(|x| x.to_string())?;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    format!("{:?}", r.state()).hash(&mut h);
    if let Ok(head) = r.find_reference("HEAD") {
        head.symbolic_target().hash(&mut h);
        head.target().map(|o| o.to_string()).hash(&mut h);
    }
    for x in r.references().map_err(|x| x.to_string())?.flatten() {
        x.name().hash(&mut h);
        x.target().map(|o| o.to_string()).hash(&mut h);
    }
    // stashes below the newest one only show up in the reflog
    r.reflog("refs/stash").map(|l| l.len()).unwrap_or(0).hash(&mut h);
    Ok(format!("{:016x}", h.finish()))
}

/// Push the current branch to a chosen remote. Sets tracking only if the branch has none.
#[tauri::command(async)]
pub fn push_to(path: String, remote: String, force: bool) -> Res<String> {
    let mut args = vec!["push"];
    if force {
        args.push("--force-with-lease");
    }
    if upstream_remote(&path).is_none() {
        args.push("-u");
    }
    args.extend([remote.as_str(), "HEAD"]);
    net(&path, &remote, &args)
}

/// Set or clear (`upstream` = None) the branch a local branch tracks.
#[tauri::command(async)]
pub fn set_upstream(path: String, branch: String, upstream: Option<String>) -> Res<String> {
    valid_ref(&branch)?;
    match upstream {
        Some(u) => {
            valid_ref(&u)?;
            let to = format!("--set-upstream-to={u}");
            git(&path, &["branch", &to, &branch])
        }
        None => git(&path, &["branch", "--unset-upstream", &branch]),
    }
}

/// Delete a branch or tag on the remote. `kind` is "branch" or "tag".
#[tauri::command(async)]
pub fn remote_ref_delete(path: String, remote: String, kind: String, name: String) -> Res<String> {
    valid_ref(&name)?;
    let prefix = match kind.as_str() {
        "branch" => "refs/heads/",
        "tag" => "refs/tags/",
        _ => return Err("bad ref kind".into()),
    };
    let full = format!("{prefix}{name}");
    net(&path, &remote, &["push", &remote, "--delete", &full])
}

fn valid_url(url: &str) -> Res<()> {
    let u = url.trim();
    // `ext::` and `fd::` are transports that run commands.
    if u.is_empty() || u.starts_with('-') || u.starts_with("ext::") || u.starts_with("fd::") || u.contains('\n') {
        return Err("Invalid remote URL".into());
    }
    Ok(())
}

#[tauri::command(async)]
pub fn remote_set_url(path: String, name: String, url: String) -> Res<String> {
    known(&path, &name)?;
    valid_url(&url)?;
    git(&path, &["remote", "set-url", &name, url.trim()])
}

#[tauri::command(async)]
pub fn remote_rename(path: String, old: String, new: String) -> Res<String> {
    known(&path, &old)?;
    valid_ref(&new)?;
    git(&path, &["remote", "rename", &old, &new])
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A repo with one commit and a bare repo added as `origin`. Returns (work, bare, root).
    pub(crate) fn with_remote(name: &str) -> (String, String, std::path::PathBuf) {
        let root = std::env::temp_dir().join(format!("githydra-rm-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (work, bare) = (root.join("work"), root.join("bare.git"));
        std::fs::create_dir_all(&work).unwrap();
        std::fs::create_dir_all(&bare).unwrap();
        let (w, b) = (work.to_string_lossy().to_string(), bare.to_string_lossy().to_string());
        git(&b, &["init", "-q", "--bare", "-b", "main"]).unwrap();
        git(&w, &["init", "-q", "-b", "main"]).unwrap();
        git(&w, &["config", "user.name", "T"]).unwrap();
        git(&w, &["config", "user.email", "t@t"]).unwrap();
        std::fs::write(work.join("a.txt"), "a\n").unwrap();
        git(&w, &["add", "-A"]).unwrap();
        git(&w, &["commit", "-q", "-m", "one"]).unwrap();
        git(&w, &["remote", "add", "origin", &b]).unwrap();
        (w, b, root)
    }

    #[test]
    fn delete_refs_and_edit_remote() {
        let (w, b, root) = with_remote("clean");
        git(&w, &["branch", "feat"]).unwrap();
        git(&w, &["tag", "v1"]).unwrap();
        git(&w, &["push", "-q", "origin", "main", "feat", "v1"]).unwrap();
        remote_ref_delete(w.clone(), "origin".into(), "branch".into(), "feat".into()).unwrap();
        remote_ref_delete(w.clone(), "origin".into(), "tag".into(), "v1".into()).unwrap();
        assert_eq!(git(&b, &["for-each-ref", "--format=%(refname)"]).unwrap(), "refs/heads/main");
        assert!(remote_ref_delete(w.clone(), "origin".into(), "note".into(), "main".into()).is_err());

        assert!(remote_set_url(w.clone(), "origin".into(), "ext::sh -c id".into()).is_err());
        remote_set_url(w.clone(), "origin".into(), "https://example.com/x.git".into()).unwrap();
        remote_rename(w.clone(), "origin".into(), "up".into()).unwrap();
        let l = remote_list(w).unwrap();
        assert_eq!((l[0].name.as_str(), l[0].url.as_str()), ("up", "https://example.com/x.git"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn several_remotes_fetch_push_and_upstream() {
        let (w, _b, root) = with_remote("multi");
        let second = root.join("second.git");
        std::fs::create_dir_all(&second).unwrap();
        let s = second.to_string_lossy().to_string();
        git(&s, &["init", "-q", "--bare", "-b", "main"]).unwrap();
        git(&w, &["remote", "add", "mirror", &s]).unwrap();
        assert_eq!(default_remote(&w).unwrap(), "origin");
        push_to(w.clone(), "mirror".into(), false).unwrap();
        assert_eq!(upstream_remote(&w).as_deref(), Some("mirror"));
        push_to(w.clone(), "origin".into(), false).unwrap();
        assert_eq!(upstream_remote(&w).as_deref(), Some("mirror"), "tracking is not stolen");
        fetch_remotes(&w, None).unwrap();
        let refs = git(&w, &["for-each-ref", "--format=%(refname:short)", "refs/remotes"]).unwrap();
        assert!(refs.contains("origin/main") && refs.contains("mirror/main"), "{refs}");
        set_upstream(w.clone(), "main".into(), Some("origin/main".into())).unwrap();
        assert_eq!(upstream_remote(&w).as_deref(), Some("origin"));
        set_upstream(w.clone(), "main".into(), None).unwrap();
        assert!(upstream_remote(&w).is_none());
        git(&w, &["remote", "add", "broken", "/does/not/exist"]).unwrap();
        let err = fetch_remotes(&w, None).unwrap_err();
        assert!(err.starts_with("broken:"), "{err}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn stamp_changes_with_refs_and_auto_fetch_runs() {
        let (w, _b, root) = with_remote("stamp");
        let a = refs_stamp(w.clone()).unwrap();
        assert_eq!(a, refs_stamp(w.clone()).unwrap());
        git(&w, &["branch", "feat"]).unwrap();
        let b = refs_stamp(w.clone()).unwrap();
        assert_ne!(a, b);
        git(&w, &["checkout", "-q", "feat"]).unwrap();
        assert_ne!(b, refs_stamp(w.clone()).unwrap(), "switching branch counts");
        auto_fetch(w.clone()).unwrap();
        git(&w, &["remote", "add", "broken", "/does/not/exist"]).unwrap();
        assert!(auto_fetch(w).unwrap_err().contains("broken"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn push_one_tag_then_all() {
        let (w, b, root) = with_remote("tags");
        git(&w, &["tag", "v1"]).unwrap();
        git(&w, &["tag", "v2"]).unwrap();
        tag_push(w.clone(), "origin".into(), Some("v1".into())).unwrap();
        assert_eq!(git(&b, &["tag"]).unwrap(), "v1");
        tag_push(w.clone(), "origin".into(), None).unwrap();
        assert_eq!(git(&b, &["tag"]).unwrap(), "v1\nv2");
        assert!(tag_push(w.clone(), "nope".into(), None).is_err());
        assert!(tag_push(w, "origin".into(), Some("--force".into())).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }
}
