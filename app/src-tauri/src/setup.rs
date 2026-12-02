//! Repository and machine setup: git identity, SSH keys, sparse checkout.

use crate::cli::{git, Res};
use serde::Serialize;

#[derive(Serialize, Debug, Default)]
pub struct Identity {
    pub local_name: String,
    pub local_email: String,
    pub global_name: String,
    pub global_email: String,
}

fn read(path: &str, scope: &str, key: &str) -> String {
    git(path, &["config", scope, "--get", key]).unwrap_or_default()
}

#[tauri::command(async)]
pub fn identity_get(path: String) -> Res<Identity> {
    Ok(Identity {
        local_name: read(&path, "--local", "user.name"),
        local_email: read(&path, "--local", "user.email"),
        global_name: read(&path, "--global", "user.name"),
        global_email: read(&path, "--global", "user.email"),
    })
}

/// Set name and email for this repository (`local`) or for the whole account (`global`).
/// Empty values remove the repository override.
#[tauri::command(async)]
pub fn identity_set(path: String, scope: String, name: String, email: String) -> Res<()> {
    let flag = match scope.as_str() {
        "local" => "--local",
        "global" => "--global",
        _ => return Err("bad scope".into()),
    };
    for (key, value) in [("user.name", name.trim()), ("user.email", email.trim())] {
        if value.starts_with('-') || value.contains(['\n', '\0']) {
            return Err(format!("Invalid value for {key}"));
        }
        if value.is_empty() {
            if scope == "global" {
                return Err("Enter both a name and an email".into());
            }
            if !read(&path, flag, key).is_empty() {
                git(&path, &["config", flag, "--unset-all", key])?;
            }
        } else {
            git(&path, &["config", flag, "--replace-all", key, value])?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::tests::init;

    #[test]
    fn repository_identity_override() {
        let (p, dir) = init("ident");
        identity_set(p.clone(), "local".into(), "Work Me".into(), "me@work.test".into()).unwrap();
        let i = identity_get(p.clone()).unwrap();
        assert_eq!((i.local_name.as_str(), i.local_email.as_str()), ("Work Me", "me@work.test"));
        identity_set(p.clone(), "local".into(), "".into(), "".into()).unwrap();
        assert_eq!(identity_get(p.clone()).unwrap().local_name, "");
        assert!(identity_set(p.clone(), "local".into(), "--global".into(), "x@y".into()).is_err());
        assert!(identity_set(p, "system".into(), "a".into(), "b".into()).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
