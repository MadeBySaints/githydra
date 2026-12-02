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

#[derive(Serialize)]
pub struct SshKey {
    pub name: String,
    pub path: String,
    /// the public half; private keys are never read
    pub public: String,
}

fn ssh_dir() -> Res<std::path::PathBuf> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).ok_or("Cannot find your home folder")?;
    Ok(std::path::PathBuf::from(home).join(".ssh"))
}

fn list_keys(dir: &std::path::Path) -> Vec<SshKey> {
    let mut v: Vec<SshKey> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|f| {
            let p = f.path();
            if p.extension()? != "pub" {
                return None;
            }
            Some(SshKey { name: p.file_stem()?.to_string_lossy().into(), path: p.to_string_lossy().into(), public: std::fs::read_to_string(&p).ok()?.trim().to_string() })
        })
        .collect();
    v.sort_by(|a, b| a.name.cmp(&b.name));
    v
}

fn generate_key(dir: &std::path::Path, name: &str, comment: &str, passphrase: &str) -> Res<SshKey> {
    let ok = !name.is_empty() && !name.starts_with(['.', '-']) && !name.ends_with(".pub") && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if !ok {
        return Err("Use letters, digits, dot, dash or underscore for the file name".into());
    }
    if !passphrase.is_empty() && passphrase.len() < 5 {
        return Err("A passphrase needs at least 5 characters".into());
    }
    std::fs::create_dir_all(dir).map_err(|x| x.to_string())?;
    let file = dir.join(name);
    if file.exists() || dir.join(format!("{name}.pub")).exists() {
        return Err(format!("{name} already exists; nothing was overwritten"));
    }
    let mut cmd = std::process::Command::new("ssh-keygen");
    cmd.args(["-q", "-t", "ed25519", "-C", comment, "-N", passphrase, "-f"]).arg(&file).stdin(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().map_err(|x| format!("Could not run ssh-keygen: {x}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    list_keys(dir).into_iter().find(|k| k.name == name).ok_or_else(|| "The key was not created".into())
}

#[tauri::command(async)]
pub fn ssh_keys() -> Res<Vec<SshKey>> {
    Ok(list_keys(&ssh_dir()?))
}

/// Create a new ed25519 key in ~/.ssh. Existing files are never overwritten.
#[tauri::command(async)]
pub fn ssh_generate(name: String, comment: String, passphrase: String) -> Res<SshKey> {
    generate_key(&ssh_dir()?, &name, &comment, &passphrase)
}

#[derive(Serialize)]
pub struct Sparse {
    pub enabled: bool,
    /// folders currently checked out (cone mode)
    pub included: Vec<String>,
    /// top-level folders in HEAD
    pub folders: Vec<String>,
}

#[tauri::command(async)]
pub fn sparse_get(path: String) -> Res<Sparse> {
    let enabled = git(&path, &["config", "--get", "core.sparseCheckout"]).map(|v| v == "true").unwrap_or(false);
    let lines = |s: String| s.lines().map(String::from).collect::<Vec<_>>();
    let included = if enabled { lines(git(&path, &["sparse-checkout", "list"])?) } else { vec![] };
    let folders = git(&path, &["-c", "core.quotePath=false", "ls-tree", "-d", "--name-only", "HEAD"]).map(lines).unwrap_or_default();
    Ok(Sparse { enabled, included, folders })
}

/// Check out only these folders (plus files in the repository root). `None` restores a full checkout.
#[tauri::command(async)]
pub fn sparse_set(path: String, folders: Option<Vec<String>>) -> Res<String> {
    let Some(folders) = folders else {
        return git(&path, &["sparse-checkout", "disable"]);
    };
    let mut input = String::new();
    for f in &folders {
        let f = f.trim().trim_matches('/');
        if f.is_empty() || f.starts_with('-') || f.contains(['\n', '\0', '*', '?', '[', '!']) || f.split('/').any(|p| p == "..") {
            return Err(format!("Invalid folder: {f}"));
        }
        input.push_str(f);
        input.push('\n');
    }
    crate::cli::run(&path, ["sparse-checkout", "set", "--cone", "--stdin"].map(String::from).to_vec(), Some(input), vec![])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::tests::init;

    #[test]
    fn generates_and_lists_a_key_without_overwriting() {
        let dir = std::env::temp_dir().join(format!("githydra-ssh-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        assert!(generate_key(&dir, "../x", "c", "").is_err());
        assert!(generate_key(&dir, "k", "c", "abc").is_err());
        let k = generate_key(&dir, "id_test", "me@test", "").unwrap();
        assert!(k.public.starts_with("ssh-ed25519 ") && k.public.ends_with("me@test"), "{}", k.public);
        assert!(generate_key(&dir, "id_test", "c", "").is_err());
        assert_eq!(list_keys(&dir).len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sparse_checkout_on_and_off() {
        let (p, dir) = init("sparse");
        for d in ["app", "docs"] {
            std::fs::create_dir_all(dir.join(d)).unwrap();
            std::fs::write(dir.join(d).join("f.txt"), "x\n").unwrap();
        }
        crate::history::tests::commit_file(&p, &dir, "root.txt", "r\n", "init");
        assert_eq!(sparse_get(p.clone()).unwrap().folders, ["app", "docs"]);
        sparse_set(p.clone(), Some(vec!["app".into()])).unwrap();
        assert!(dir.join("app/f.txt").exists() && dir.join("root.txt").exists() && !dir.join("docs/f.txt").exists());
        let s = sparse_get(p.clone()).unwrap();
        assert!(s.enabled && s.included == ["app"]);
        assert!(sparse_set(p.clone(), Some(vec!["../x".into()])).is_err());
        sparse_set(p.clone(), None).unwrap();
        assert!(dir.join("docs/f.txt").exists() && !sparse_get(p).unwrap().enabled);
        let _ = std::fs::remove_dir_all(&dir);
    }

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
