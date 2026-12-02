//! Remotes: listing, publishing tags, cleanup and tracking. Network calls go through system git.

use crate::cli::{run, Res};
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

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::cli::git;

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
