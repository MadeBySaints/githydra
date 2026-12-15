//! Remote providers (GitHub, Forgejo/Gitea): token storage in the OS keychain and repo listing.
//! Tokens are only ever sent to the host they were saved for.

use crate::cli::Res;
use base64::Engine;
use serde::Serialize;
use std::time::Duration;

const SERVICE: &str = "githydra";

fn entry(host: &str) -> Res<keyring::Entry> {
    keyring::Entry::new(SERVICE, host).map_err(|x| x.to_string())
}
pub fn token_get(host: &str) -> Option<String> {
    entry(host).ok()?.get_password().ok()
}
pub fn host_of(url: &str) -> Option<String> {
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"))?;
    let host = rest.split('/').next()?.rsplit('@').next()?;
    Some(host.to_lowercase())
}

/// `-c http.extraHeader=...` args that authenticate git over HTTPS for a saved host token.
pub fn auth_args(url: &str) -> Vec<String> {
    let Some(host) = host_of(url) else { return vec![] };
    let Some(tok) = token_get(&host) else { return vec![] };
    let creds = if host == "github.com" { format!("x-access-token:{tok}") } else { format!("{tok}:") };
    let b64 = base64::engine::general_purpose::STANDARD.encode(creds);
    vec!["-c".into(), format!("http.extraHeader=Authorization: Basic {b64}")]
}

#[tauri::command(async)]
pub fn token_set(host: String, token: String) -> Res<()> {
    entry(&host.to_lowercase())?.set_password(token.trim()).map_err(|x| x.to_string())
}
#[tauri::command(async)]
pub fn token_has(host: String) -> bool {
    token_get(&host.to_lowercase()).is_some()
}
#[tauri::command(async)]
pub fn token_delete(host: String) -> Res<()> {
    entry(&host.to_lowercase())?.delete_credential().map_err(|x| x.to_string())
}

#[derive(Serialize)]
pub struct RemoteRepo {
    name: String,
    full_name: String,
    clone_url: String,
    private: bool,
    description: String,
    updated: String,
}

/// kind: "github" | "forgejo" (Gitea-compatible). base: e.g. https://git.example.com for forgejo.
#[tauri::command(async)]
pub fn list_repos(kind: String, base: String) -> Res<Vec<RemoteRepo>> {
    let (api, host, per_page, hdr) = match kind.as_str() {
        "github" => ("https://api.github.com/user/repos?affiliation=owner&sort=updated".to_string(), "github.com".to_string(), 100, "Bearer"),
        "forgejo" => {
            let b = base.trim_end_matches('/');
            (format!("{b}/api/v1/user/repos?"), host_of(b).ok_or("Enter the server address, like https://git.example.com")?, 50, "token")
        }
        _ => return Err("unknown provider".into()),
    };
    let tok = token_get(&host).ok_or_else(|| format!("Add an access token for {host} first"))?;
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(30))).build().into();
    let size_param = if kind == "github" { "per_page" } else { "limit" };
    let mut out = vec![];
    for page in 1..=50 {
        let url = format!("{api}&{size_param}={per_page}&page={page}");
        let mut resp = agent
            .get(&url)
            .header("Authorization", format!("{hdr} {tok}"))
            .header("Accept", "application/json")
            .header("User-Agent", "Githydra")
            .call()
            .map_err(|x| format!("{host}: {x}"))?;
        let v: serde_json::Value = resp.body_mut().read_json().map_err(|x| x.to_string())?;
        let arr = v.as_array().ok_or("unexpected response")?;
        for r in arr {
            let s = |k: &str| r.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
            out.push(RemoteRepo {
                name: s("name"),
                full_name: s("full_name"),
                clone_url: s("clone_url"),
                private: r.get("private").and_then(|x| x.as_bool()).unwrap_or(false),
                description: s("description"),
                updated: if kind == "github" { s("pushed_at") } else { s("updated_at") },
            });
        }
        if arr.len() < per_page {
            break;
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hosts() {
        assert_eq!(host_of("https://git.hydrasoftware.dev/me/x.git").as_deref(), Some("git.hydrasoftware.dev"));
        assert_eq!(host_of("https://user@GitHub.com/a/b").as_deref(), Some("github.com"));
        assert_eq!(host_of("git@github.com:a/b.git"), None);
    }
}
