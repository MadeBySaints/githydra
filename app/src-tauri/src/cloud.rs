//! Bring your own cloud: everything goes into a folder that the user's own sync client
//! (Google Drive, OneDrive, Dropbox, iCloud Drive, Nextcloud, ...) already uploads.
//! Githydra never signs in to a cloud service and makes no network requests here.

use crate::cli::Res;
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Serialize, Debug, PartialEq)]
pub struct CloudFolder {
    pub service: String,
    pub path: String,
}

fn detect(home: &Path, onedrive: &[PathBuf], drives: &[PathBuf], dropbox_info: Option<String>) -> Vec<CloudFolder> {
    let mut found: Vec<(&str, PathBuf)> = onedrive.iter().map(|p| ("OneDrive", p.clone())).collect();
    for d in drives {
        found.push(("Google Drive", d.join("My Drive")));
    }
    for (service, name) in [("Google Drive", "My Drive"), ("Google Drive", "Google Drive"), ("OneDrive", "OneDrive"), ("Dropbox", "Dropbox"), ("iCloud Drive", "iCloudDrive"), ("Nextcloud", "Nextcloud")] {
        found.push((service, home.join(name)));
    }
    if let Some(v) = dropbox_info.and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok()) {
        for account in ["personal", "business"] {
            if let Some(p) = v[account]["path"].as_str() {
                found.push(("Dropbox", p.into()));
            }
        }
    }
    let mut out: Vec<CloudFolder> = vec![];
    for (service, p) in found {
        let path = p.to_string_lossy().to_string();
        if p.is_dir() && !out.iter().any(|f| f.path.eq_ignore_ascii_case(&path)) {
            out.push(CloudFolder { service: service.into(), path });
        }
    }
    out
}

/// Synced folders that appear to exist on this computer.
#[tauri::command(async)]
pub fn cloud_detect() -> Vec<CloudFolder> {
    let var = |k: &str| std::env::var_os(k).map(PathBuf::from);
    let Some(home) = var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) else { return vec![] };
    let onedrive: Vec<PathBuf> = ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"].iter().filter_map(|k| var(k)).collect();
    // Google Drive for desktop mounts itself as a drive letter on Windows.
    let drives: Vec<PathBuf> = if cfg!(windows) { ('D'..='Z').map(|c| PathBuf::from(format!("{c}:\\"))).collect() } else { vec![] };
    let info = ["APPDATA", "LOCALAPPDATA"].iter().filter_map(|k| var(k)).map(|d| d.join("Dropbox").join("info.json")).chain([home.join(".dropbox").join("info.json")]).find_map(|p| std::fs::read_to_string(p).ok());
    detect(&home, &onedrive, &drives, info)
}

#[derive(Serialize)]
pub struct CloudFile {
    pub name: String,
    pub size: u64,
    /// seconds since 1970
    pub modified: u64,
}

const MAX_PATCH: u64 = 20 * 1024 * 1024;

fn extension(kind: &str) -> Res<&'static str> {
    match kind {
        "patches" => Ok("patch"),
        "backups" => Ok("bundle"),
        _ => Err("Unknown cloud folder".into()),
    }
}

/// `<root>/Githydra/<kind>`, created on demand. The root itself must already exist.
fn area(root: &str, kind: &str) -> Res<PathBuf> {
    let r = Path::new(root);
    if !r.is_absolute() || !r.is_dir() {
        return Err(format!("The cloud folder is not available: {root}"));
    }
    extension(kind)?;
    let d = r.join("Githydra").join(kind);
    std::fs::create_dir_all(&d).map_err(|x| x.to_string())?;
    Ok(d)
}

/// A file directly inside the area; anything that could point elsewhere is refused.
fn file_in(root: &str, kind: &str, name: &str) -> Res<PathBuf> {
    let ext = extension(kind)?;
    if name.starts_with('.') || name.contains(['/', '\\', ':', '\0']) || !name.ends_with(&format!(".{ext}")) {
        return Err("Invalid file name".into());
    }
    Ok(area(root, kind)?.join(name))
}

fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn slug(s: &str) -> String {
    let t: String = s.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).take(60).collect();
    t.trim_matches('-').to_string()
}

/// `<repository folder>[-label]-<time>.<ext>`
fn new_name(repo: &str, label: &str, ext: &str) -> String {
    let base = Path::new(repo).file_name().map(|n| slug(&n.to_string_lossy())).unwrap_or_default();
    let parts: Vec<String> = [base, slug(label), now_secs().to_string()].into_iter().filter(|p| !p.is_empty()).collect();
    format!("{}.{ext}", parts.join("-"))
}

#[tauri::command(async)]
pub fn cloud_list(root: String, kind: String) -> Res<Vec<CloudFile>> {
    let ext = extension(&kind)?;
    let mut v: Vec<CloudFile> = std::fs::read_dir(area(&root, &kind)?)
        .map_err(|x| x.to_string())?
        .flatten()
        .filter_map(|f| {
            let name = f.file_name().to_string_lossy().to_string();
            let m = f.metadata().ok()?;
            if !m.is_file() || name.starts_with('.') || !name.ends_with(&format!(".{ext}")) {
                return None;
            }
            let modified = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
            Some(CloudFile { name, size: m.len(), modified })
        })
        .collect();
    v.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| b.name.cmp(&a.name)));
    Ok(v)
}

#[tauri::command(async)]
pub fn cloud_delete(root: String, kind: String, name: String) -> Res<()> {
    std::fs::remove_file(file_in(&root, &kind, &name)?).map_err(|x| x.to_string())
}

/// Put the uncommitted changes into the cloud folder as a patch. Returns the file name.
#[tauri::command(async)]
pub fn cloud_patch_save(path: String, root: String, label: String) -> Res<String> {
    let name = new_name(&path, &label, "patch");
    let dest = file_in(&root, "patches", &name)?;
    if dest.exists() {
        return Err("A patch with that name was just saved; try again".into());
    }
    std::fs::write(dest, crate::share::share_create(path)?).map_err(|x| x.to_string())?;
    Ok(name)
}

#[tauri::command(async)]
pub fn cloud_patch_read(root: String, name: String) -> Res<String> {
    let f = file_in(&root, "patches", &name)?;
    if std::fs::metadata(&f).map_err(|x| x.to_string())?.len() > MAX_PATCH {
        return Err("That patch is larger than 20 MB".into());
    }
    std::fs::read_to_string(f).map_err(|x| format!("Could not read the patch (is it still syncing?): {x}"))
}

/// Write every branch and tag into one `git bundle` file in the cloud folder. A bundle is a single
/// finished file, so a sync client cannot corrupt it the way it can a live `.git` folder.
#[tauri::command(async)]
pub fn cloud_backup(path: String, root: String) -> Res<String> {
    let name = new_name(&path, "", "bundle");
    let dest = file_in(&root, "backups", &name)?;
    if dest.exists() {
        return Err("A backup was just made; try again in a moment".into());
    }
    let tmp = std::env::temp_dir().join(format!("githydra-{}-{name}", std::process::id()));
    let t = tmp.to_string_lossy().to_string();
    let made = crate::cli::git(&path, &["bundle", "create", &t, "--all"])
        .and_then(|_| crate::cli::git(&path, &["bundle", "verify", &t]))
        .and_then(|_| std::fs::copy(&tmp, &dest).map(|_| ()).map_err(|x| x.to_string()).map(|_| String::new()));
    let _ = std::fs::remove_file(&tmp);
    made.map(|_| name)
}

/// Clone a backup into `dest` (which must not exist or be empty) with all its branches.
#[tauri::command(async)]
pub fn cloud_restore(root: String, name: String, dest: String) -> Res<String> {
    use crate::cli::git;
    let bundle = file_in(&root, "backups", &name)?;
    let d = Path::new(&dest);
    if !d.is_absolute() || std::fs::read_dir(d).map(|mut e| e.next().is_some()).unwrap_or(false) || d.is_file() {
        return Err("Choose a new or empty folder".into());
    }
    let parent = d.parent().ok_or("bad destination")?;
    std::fs::create_dir_all(parent).map_err(|x| x.to_string())?;
    git(&parent.to_string_lossy(), &["clone", "-q", "--", &bundle.to_string_lossy(), &dest])?;
    let have = git(&dest, &["for-each-ref", "--format=%(refname:short)", "refs/heads"])?;
    let remote = git(&dest, &["for-each-ref", "--format=%(refname)", "refs/remotes/origin"])?;
    for full in remote.lines() {
        let Some(branch) = full.strip_prefix("refs/remotes/origin/") else { continue };
        if branch != "HEAD" && !have.lines().any(|h| h == branch) {
            git(&dest, &["branch", "--no-track", branch, full])?;
        }
    }
    // the bundle is not a real remote
    git(&dest, &["remote", "remove", "origin"])?;
    Ok(dest)
}

const MAX_SETTINGS: u64 = 1024 * 1024;

fn settings_file(root: &str) -> Res<PathBuf> {
    Ok(area(root, "patches")?.with_file_name("settings.json"))
}

#[tauri::command(async)]
pub fn cloud_settings_write(root: String, json: String) -> Res<()> {
    if json.len() as u64 > MAX_SETTINGS {
        return Err("The settings are unexpectedly large".into());
    }
    std::fs::write(settings_file(&root)?, json).map_err(|x| x.to_string())
}

#[tauri::command(async)]
pub fn cloud_settings_read(root: String) -> Res<String> {
    let f = settings_file(&root)?;
    let m = std::fs::metadata(&f).map_err(|_| "No saved settings in the cloud folder yet".to_string())?;
    if m.len() > MAX_SETTINGS {
        return Err("The settings file is unexpectedly large".into());
    }
    std::fs::read_to_string(f).map_err(|x| x.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli::git;
    use crate::history::tests::{commit_file, init};

    fn root(name: &str) -> (String, PathBuf) {
        let d = std::env::temp_dir().join(format!("githydra-cloud-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        (d.to_string_lossy().to_string(), d)
    }

    #[test]
    fn settings_round_trip() {
        let (r, rdir) = root("settings");
        assert!(cloud_settings_read(r.clone()).is_err());
        cloud_settings_write(r.clone(), "{\"a\":1}".into()).unwrap();
        assert_eq!(cloud_settings_read(r.clone()).unwrap(), "{\"a\":1}");
        assert!(rdir.join("Githydra").join("settings.json").exists());
        assert!(cloud_settings_write(r, "x".repeat(2 * 1024 * 1024)).is_err());
        let _ = std::fs::remove_dir_all(&rdir);
    }

    #[test]
    fn backup_and_restore_every_branch() {
        let (p, dir) = init("cloudbackup");
        let (r, rdir) = root("backup");
        commit_file(&p, &dir, "a.txt", "one\n", "start");
        git(&p, &["branch", "feature/x"]).unwrap();
        git(&p, &["tag", "v1"]).unwrap();
        let name = cloud_backup(p.clone(), r.clone()).unwrap();
        let dest = rdir.join("restored").to_string_lossy().to_string();
        cloud_restore(r.clone(), name.clone(), dest.clone()).unwrap();
        assert_eq!(git(&dest, &["for-each-ref", "--format=%(refname)"]).unwrap(), "refs/heads/feature/x\nrefs/heads/main\nrefs/tags/v1");
        assert!(git(&dest, &["remote"]).unwrap().is_empty());
        assert!(cloud_restore(r.clone(), name, dest).is_err(), "folder is not empty");
        assert!(cloud_restore(r, "../x.bundle".into(), "/tmp/y".into()).is_err());
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&rdir);
    }

    #[test]
    fn patches_go_through_the_folder() {
        let (p, dir) = init("cloudpatch");
        let (r, rdir) = root("patch");
        commit_file(&p, &dir, "a.txt", "one\n", "start");
        std::fs::write(dir.join("a.txt"), "two\n").unwrap();
        let name = cloud_patch_save(p.clone(), r.clone(), "my fix / v2".into()).unwrap();
        assert!(name.contains("my-fix---v2") && name.ends_with(".patch"), "{name}");
        assert_eq!(cloud_list(r.clone(), "patches".into()).unwrap()[0].name, name);
        git(&p, &["checkout", "-q", "--", "a.txt"]).unwrap();
        let text = cloud_patch_read(r.clone(), name.clone()).unwrap();
        crate::share::share_apply(p.clone(), text, false).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "two\n");
        for bad in ["../x.patch", "x.txt", "a/b.patch", ".hidden.patch"] {
            assert!(cloud_patch_read(r.clone(), bad.into()).is_err(), "{bad}");
        }
        assert!(cloud_list(r.clone(), "..".into()).is_err());
        assert!(cloud_list("relative".into(), "patches".into()).is_err());
        cloud_delete(r.clone(), "patches".into(), name).unwrap();
        assert!(cloud_list(r, "patches".into()).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&rdir);
    }

    #[test]
    fn finds_synced_folders_once() {
        let home = std::env::temp_dir().join(format!("githydra-cloud-home-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        for d in ["OneDrive", "Nextcloud", "G/My Drive", "elsewhere/Dropbox"] {
            std::fs::create_dir_all(home.join(d)).unwrap();
        }
        let info = serde_json::json!({"personal": {"path": home.join("elsewhere/Dropbox")}}).to_string();
        let f = detect(&home, &[home.join("OneDrive")], &[home.join("G"), home.join("missing")], Some(info));
        let services: Vec<&str> = f.iter().map(|x| x.service.as_str()).collect();
        assert_eq!(services, ["OneDrive", "Google Drive", "Nextcloud", "Dropbox"]);
        let _ = std::fs::remove_dir_all(&home);
    }
}
