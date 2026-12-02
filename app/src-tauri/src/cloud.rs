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

#[cfg(test)]
mod tests {
    use super::*;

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
