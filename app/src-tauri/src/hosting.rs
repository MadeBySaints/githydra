//! Hosting-service integration: pull/merge requests, issues, CI status, OAuth device flow, Launchpad,
//! and repo listing for GitHub, Forgejo/Gitea, GitLab, Bitbucket Cloud and Azure DevOps.
//! Tokens come from the OS keychain (see provider.rs) and are only sent to the host they were saved for.
//! Network paths are written against the public REST docs and are NOT tested against live services;
//! the pure parts (remote parsing, JSON mapping) have unit tests.

use crate::cli::{git, Res};
use crate::provider::{host_of, token_get};
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

// ---------------------------------------------------------------- kinds & remote parsing

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Github,
    Forgejo,
    Gitlab,
    Bitbucket,
    Azure,
}
impl Kind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Kind::Github => "github",
            Kind::Forgejo => "forgejo",
            Kind::Gitlab => "gitlab",
            Kind::Bitbucket => "bitbucket",
            Kind::Azure => "azure",
        }
    }
    pub fn parse(s: &str) -> Option<Kind> {
        Some(match s {
            "github" => Kind::Github,
            "forgejo" | "gitea" => Kind::Forgejo,
            "gitlab" => Kind::Gitlab,
            "bitbucket" => Kind::Bitbucket,
            "azure" => Kind::Azure,
            _ => return None,
        })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Parsed {
    pub scheme: String,
    pub host: String,
    pub path: String,
}

/// Parse https://, http://, ssh:// and scp-like (git@host:owner/repo.git) remote URLs.
pub fn parse_remote(url: &str) -> Option<Parsed> {
    let url = url.trim();
    let clean = |p: &str| {
        let p = p.trim_matches('/');
        p.strip_suffix(".git").unwrap_or(p).to_string()
    };
    let (scheme, rest) = if let Some(r) = url.strip_prefix("https://") {
        ("https", r)
    } else if let Some(r) = url.strip_prefix("http://") {
        ("http", r)
    } else if let Some(r) = url.strip_prefix("ssh://") {
        ("ssh", r)
    } else if url.contains("://") {
        return None;
    } else {
        let (left, path) = url.split_once(':')?;
        let host = left.rsplit('@').next()?;
        if host.len() < 2 || host.contains('\\') || host.contains('/') {
            return None;
        }
        return Some(Parsed { scheme: "ssh".into(), host: host.to_lowercase(), path: clean(path) });
    };
    let (auth, path) = rest.split_once('/')?;
    let mut host = auth.rsplit('@').next()?.to_lowercase();
    if scheme == "ssh" {
        host = host.split(':').next()?.to_string();
    }
    if host.is_empty() {
        return None;
    }
    Some(Parsed { scheme: scheme.into(), host, path: clean(path) })
}

pub fn classify(host: &str) -> Kind {
    let h = host.split(':').next().unwrap_or(host).to_lowercase();
    if h == "github.com" {
        Kind::Github
    } else if h == "gitlab.com" || h.contains("gitlab") {
        Kind::Gitlab
    } else if h == "bitbucket.org" {
        Kind::Bitbucket
    } else if h == "dev.azure.com" || h == "ssh.dev.azure.com" || h.ends_with(".visualstudio.com") {
        Kind::Azure
    } else {
        Kind::Forgejo
    }
}

pub fn enc(s: &str) -> String {
    let mut o = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            o.push(b as char);
        } else {
            o.push_str(&format!("%{b:02X}"));
        }
    }
    o
}
pub fn dec(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct RepoRef {
    pub kind: &'static str,
    #[serde(skip)]
    pub k: Option<Kind>,
    /// Keychain host key.
    pub host: String,
    pub web: String,
    pub full: String,
    pub owner: String,
    pub name: String,
    pub org: String,
    pub project: String,
}
impl RepoRef {
    fn kind(&self) -> Kind {
        self.k.unwrap_or(Kind::Forgejo)
    }
}

pub fn repo_ref(url: &str, over: Option<Kind>) -> Res<RepoRef> {
    let p = parse_remote(url).ok_or("This remote URL is not recognized as a hosted repository")?;
    let kind = over.unwrap_or_else(|| classify(&p.host));
    let segs: Vec<String> = p.path.split('/').filter(|s| !s.is_empty()).map(dec).collect();
    let web_scheme = if p.scheme == "http" { "http" } else { "https" };
    let web_host = p.host.clone();
    let mut r = RepoRef {
        kind: kind.as_str(),
        k: Some(kind),
        host: p.host.clone(),
        web: format!("{web_scheme}://{web_host}"),
        full: segs.join("/"),
        owner: String::new(),
        name: String::new(),
        org: String::new(),
        project: String::new(),
    };
    if kind == Kind::Azure {
        let (org, project, repo) = if let Some(i) = segs.iter().position(|s| s == "_git") {
            let repo = segs.get(i + 1).cloned().ok_or("Azure DevOps URL has no repository")?;
            let project = if i > 0 { segs[i - 1].clone() } else { repo.clone() };
            let org = if p.host.ends_with(".visualstudio.com") {
                p.host.trim_end_matches(".visualstudio.com").to_string()
            } else if i >= 2 {
                segs[0].clone()
            } else {
                String::new()
            };
            (org, project, repo)
        } else if segs.len() >= 4 && segs[0] == "v3" {
            (segs[1].clone(), segs[2].clone(), segs[3].clone())
        } else {
            return Err("Unrecognized Azure DevOps remote URL".into());
        };
        if org.is_empty() {
            return Err("Could not find the Azure DevOps organization in the remote URL".into());
        }
        r.host = "dev.azure.com".into();
        r.web = "https://dev.azure.com".into();
        r.full = format!("{org}/{project}/{repo}");
        r.owner = format!("{org}/{project}");
        r.name = repo;
        r.org = org;
        r.project = project;
        return Ok(r);
    }
    if segs.len() < 2 {
        return Err("Remote URL needs an owner and repository name".into());
    }
    r.name = segs.last().unwrap().clone();
    r.owner = if kind == Kind::Gitlab { segs[..segs.len() - 1].join("/") } else { segs[0].clone() };
    if kind != Kind::Gitlab {
        r.name = segs[1].clone();
        r.full = format!("{}/{}", segs[0], segs[1]);
    }
    Ok(r)
}

/// Pick origin (or the first remote) of a local repository.
fn remote_url(path: &str) -> Res<String> {
    let list = git(path, &["remote"])?;
    let names: Vec<&str> = list.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
    let name = if names.contains(&"origin") { "origin" } else { *names.first().ok_or("This repository has no remote")? };
    Ok(git(path, &["remote", "get-url", name])?.trim().to_string())
}
fn kind_override(host: &str) -> Option<Kind> {
    token_get(&format!("kind:{host}")).and_then(|k| Kind::parse(&k))
}
fn resolve(path: &str) -> Res<RepoRef> {
    let url = remote_url(path)?;
    let host = parse_remote(&url).map(|p| p.host).unwrap_or_default();
    repo_ref(&url, kind_override(&host))
}

// ---------------------------------------------------------------- HTTP

enum Body {
    Json(Value),
    Raw(String, &'static str),
}

struct Api {
    agent: ureq::Agent,
    headers: Vec<(String, String)>,
}
impl Api {
    fn new(kind: Kind, tok: Option<&str>) -> Api {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(30)))
            .http_status_as_error(false)
            .build()
            .into();
        let mut headers = vec![("Accept".to_string(), "application/json".to_string()), ("User-Agent".to_string(), "Githydra".to_string())];
        if let Some(t) = tok {
            headers.push(("Authorization".into(), auth_value(kind, t)));
        }
        Api { agent, headers }
    }
    fn call(&self, method: &str, url: &str, body: Option<Body>) -> Res<Value> {
        macro_rules! hdrs {
            ($r:expr) => {{
                let mut r = $r;
                for (k, v) in &self.headers {
                    r = r.header(k.as_str(), v.as_str());
                }
                r
            }};
        }
        let result = if method == "GET" {
            hdrs!(self.agent.get(url)).call()
        } else {
            let r = match method {
                "POST" => hdrs!(self.agent.post(url)),
                "PUT" => hdrs!(self.agent.put(url)),
                "PATCH" => hdrs!(self.agent.patch(url)),
                _ => return Err(format!("unsupported method {method}")),
            };
            match body {
                Some(Body::Json(v)) => r.send_json(&v),
                Some(Body::Raw(s, ct)) => r.header("Content-Type", ct).send(s),
                None => r.send_empty(),
            }
        };
        let mut resp = result.map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        if status >= 400 {
            let msg = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|v| {
                    ["message", "error_description", "error", "errorMessage"].iter().find_map(|k| match &v[*k] {
                        Value::String(s) => Some(s.clone()),
                        Value::Object(o) => o.get("message").and_then(|m| m.as_str()).map(String::from),
                        _ => None,
                    })
                })
                .unwrap_or_else(|| text.chars().take(300).collect());
            let hint = if status == 401 || status == 403 { " (check the access token in Accounts)" } else { "" };
            return Err(format!("{status}: {msg}{hint}"));
        }
        if text.trim().is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(&text).map_err(|e| format!("bad response: {e}"))
    }
    fn get(&self, url: &str) -> Res<Value> {
        self.call("GET", url, None)
    }
    fn send(&self, method: &str, url: &str, body: Value) -> Res<Value> {
        self.call(method, url, Some(Body::Json(body)))
    }
}

fn auth_value(kind: Kind, tok: &str) -> String {
    let b64 = |s: String| base64::engine::general_purpose::STANDARD.encode(s);
    match kind {
        Kind::Github | Kind::Gitlab => format!("Bearer {tok}"),
        Kind::Forgejo => format!("token {tok}"),
        Kind::Bitbucket if tok.contains(':') => format!("Basic {}", b64(tok.to_string())),
        Kind::Bitbucket => format!("Bearer {tok}"),
        Kind::Azure => format!("Basic {}", b64(format!(":{tok}"))),
    }
}

struct Ctx {
    r: RepoRef,
    api: Api,
    base: String,
}
fn ctx(path: &str) -> Res<Ctx> {
    let r = resolve(path)?;
    let tok = token_get(&r.host).ok_or_else(|| format!("Add an access token for {} in Accounts first", r.host))?;
    let kind = r.kind();
    let base = match kind {
        Kind::Github => format!("{}/repos/{}/{}", api_root(kind, &r.host, ""), enc(&r.owner), enc(&r.name)),
        Kind::Forgejo => format!("{}/api/v1/repos/{}/{}", r.web, enc(&r.owner), enc(&r.name)),
        Kind::Gitlab => format!("{}/api/v4/projects/{}", r.web, enc(&r.full)),
        Kind::Bitbucket => format!("https://api.bitbucket.org/2.0/repositories/{}/{}", enc(&r.owner), enc(&r.name)),
        Kind::Azure => format!("https://dev.azure.com/{}/{}/_apis/git/repositories/{}", enc(&r.org), enc(&r.project), enc(&r.name)),
    };
    Ok(Ctx { api: Api::new(kind, Some(&tok)), r, base })
}
fn api_root(kind: Kind, host: &str, org: &str) -> String {
    match kind {
        Kind::Github if host == "github.com" => "https://api.github.com".into(),
        Kind::Github => format!("https://{host}/api/v3"),
        Kind::Forgejo => format!("https://{host}/api/v1"),
        Kind::Gitlab => format!("https://{host}/api/v4"),
        Kind::Bitbucket => "https://api.bitbucket.org/2.0".into(),
        Kind::Azure => format!("https://dev.azure.com/{}", enc(org)),
    }
}

// ---------------------------------------------------------------- JSON helpers

fn at<'a>(v: &'a Value, p: &str) -> &'a Value {
    let mut c = v;
    for k in p.split('.') {
        c = &c[k];
    }
    c
}
fn s(v: &Value, p: &str) -> String {
    match at(v, p) {
        Value::String(x) => x.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}
fn n(v: &Value, p: &str) -> i64 {
    at(v, p).as_i64().unwrap_or(0)
}
fn b(v: &Value, p: &str) -> bool {
    at(v, p).as_bool().unwrap_or(false)
}
fn list_of(v: &Value, key: &str) -> Vec<Value> {
    if let Some(a) = v.as_array() {
        a.clone()
    } else {
        v[key].as_array().cloned().unwrap_or_default()
    }
}

// ---------------------------------------------------------------- models

#[derive(Serialize, Debug, Clone, Default)]
pub struct Pr {
    pub number: i64,
    pub title: String,
    pub body: String,
    /// open | closed | merged
    pub state: String,
    pub author: String,
    pub source: String,
    pub target: String,
    pub url: String,
    pub created: String,
    pub updated: String,
    pub draft: bool,
    pub comments: i64,
    pub repo: String,
}
#[derive(Serialize, Debug, Clone, Default)]
pub struct Issue {
    pub number: i64,
    pub title: String,
    pub body: String,
    /// open | closed
    pub state: String,
    pub author: String,
    pub labels: Vec<String>,
    pub url: String,
    pub created: String,
    pub updated: String,
    pub comments: i64,
    pub repo: String,
}
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Comment {
    pub author: String,
    pub body: String,
    pub created: String,
}
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Review {
    pub author: String,
    /// approved | changes_requested | commented | pending
    pub state: String,
    pub body: String,
}
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Check {
    pub name: String,
    /// success | failure | pending | neutral
    pub state: String,
    pub url: String,
}
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct CiStatus {
    /// success | failure | pending | neutral | none
    pub overall: String,
    pub checks: Vec<Check>,
}

pub fn pr_gh(v: &Value, repo: &str) -> Pr {
    let merged = b(v, "merged") || !s(v, "merged_at").is_empty();
    let state = if merged { "merged" } else if s(v, "state") == "open" { "open" } else { "closed" };
    let title = s(v, "title");
    Pr {
        number: n(v, "number"),
        draft: b(v, "draft") || title.to_lowercase().starts_with("wip:"),
        title,
        body: s(v, "body"),
        state: state.into(),
        author: s(v, "user.login"),
        source: s(v, "head.ref"),
        target: s(v, "base.ref"),
        url: s(v, "html_url"),
        created: s(v, "created_at"),
        updated: s(v, "updated_at"),
        comments: n(v, "comments"),
        repo: repo.into(),
    }
}
pub fn pr_gl(v: &Value, repo: &str) -> Pr {
    let state = match s(v, "state").as_str() {
        "opened" => "open",
        "merged" => "merged",
        _ => "closed",
    };
    Pr {
        number: n(v, "iid"),
        title: s(v, "title"),
        body: s(v, "description"),
        state: state.into(),
        author: s(v, "author.username"),
        source: s(v, "source_branch"),
        target: s(v, "target_branch"),
        url: s(v, "web_url"),
        created: s(v, "created_at"),
        updated: s(v, "updated_at"),
        draft: b(v, "draft") || b(v, "work_in_progress"),
        comments: n(v, "user_notes_count"),
        repo: repo.into(),
    }
}
pub fn pr_bb(v: &Value, repo: &str) -> Pr {
    let state = match s(v, "state").as_str() {
        "OPEN" => "open",
        "MERGED" => "merged",
        _ => "closed",
    };
    Pr {
        number: n(v, "id"),
        title: s(v, "title"),
        body: s(v, "description"),
        state: state.into(),
        author: s(v, "author.display_name"),
        source: s(v, "source.branch.name"),
        target: s(v, "destination.branch.name"),
        url: s(v, "links.html.href"),
        created: s(v, "created_on"),
        updated: s(v, "updated_on"),
        draft: b(v, "draft"),
        comments: n(v, "comment_count"),
        repo: repo.into(),
    }
}
pub fn pr_az(v: &Value, repo: &str) -> Pr {
    let state = match s(v, "status").as_str() {
        "active" => "open",
        "completed" => "merged",
        _ => "closed",
    };
    let id = n(v, "pullRequestId");
    let upd = if s(v, "closedDate").is_empty() { s(v, "creationDate") } else { s(v, "closedDate") };
    Pr {
        number: id,
        title: s(v, "title"),
        body: s(v, "description"),
        state: state.into(),
        author: s(v, "createdBy.displayName"),
        source: s(v, "sourceRefName").trim_start_matches("refs/heads/").to_string(),
        target: s(v, "targetRefName").trim_start_matches("refs/heads/").to_string(),
        url: format!("{}/pullrequest/{id}", s(v, "repository.webUrl")),
        created: s(v, "creationDate"),
        updated: upd,
        draft: b(v, "isDraft"),
        comments: 0,
        repo: repo.into(),
    }
}
fn pr_map(kind: Kind, v: &Value, repo: &str) -> Pr {
    match kind {
        Kind::Github | Kind::Forgejo => pr_gh(v, repo),
        Kind::Gitlab => pr_gl(v, repo),
        Kind::Bitbucket => pr_bb(v, repo),
        Kind::Azure => pr_az(v, repo),
    }
}

pub fn issue_gh(v: &Value, repo: &str) -> Issue {
    Issue {
        number: n(v, "number"),
        title: s(v, "title"),
        body: s(v, "body"),
        state: if s(v, "state") == "open" { "open" } else { "closed" }.into(),
        author: s(v, "user.login"),
        labels: v["labels"].as_array().map(|a| a.iter().map(|l| s(l, "name")).collect()).unwrap_or_default(),
        url: s(v, "html_url"),
        created: s(v, "created_at"),
        updated: s(v, "updated_at"),
        comments: n(v, "comments"),
        repo: repo.into(),
    }
}
pub fn issue_gl(v: &Value, repo: &str) -> Issue {
    Issue {
        number: n(v, "iid"),
        title: s(v, "title"),
        body: s(v, "description"),
        state: if s(v, "state") == "opened" { "open" } else { "closed" }.into(),
        author: s(v, "author.username"),
        labels: v["labels"].as_array().map(|a| a.iter().filter_map(|l| l.as_str().map(String::from)).collect()).unwrap_or_default(),
        url: s(v, "web_url"),
        created: s(v, "created_at"),
        updated: s(v, "updated_at"),
        comments: n(v, "user_notes_count"),
        repo: repo.into(),
    }
}
pub fn issue_bb(v: &Value, repo: &str) -> Issue {
    let open = matches!(s(v, "state").as_str(), "new" | "open" | "on hold");
    Issue {
        number: n(v, "id"),
        title: s(v, "title"),
        body: s(v, "content.raw"),
        state: if open { "open" } else { "closed" }.into(),
        author: s(v, "reporter.display_name"),
        labels: vec![],
        url: s(v, "links.html.href"),
        created: s(v, "created_on"),
        updated: s(v, "updated_on"),
        comments: 0,
        repo: repo.into(),
    }
}
pub fn issue_az(v: &Value, org_proj_web: &str, repo: &str) -> Issue {
    let f = &v["fields"];
    let g = |k: &str| match &f[k] {
        Value::String(x) => x.clone(),
        _ => String::new(),
    };
    let id = n(v, "id");
    let open = !matches!(g("System.State").as_str(), "Closed" | "Done" | "Removed" | "Resolved");
    Issue {
        number: id,
        title: g("System.Title"),
        body: g("System.Description"),
        state: if open { "open" } else { "closed" }.into(),
        author: f["System.CreatedBy"]["displayName"].as_str().unwrap_or("").to_string(),
        labels: g("System.Tags").split(';').map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect(),
        url: format!("{org_proj_web}/_workitems/edit/{id}"),
        created: g("System.CreatedDate"),
        updated: g("System.ChangedDate"),
        comments: f["System.CommentCount"].as_i64().unwrap_or(0),
        repo: repo.into(),
    }
}

/// Normalize a provider-specific CI state string.
pub fn ci_state(st: &str) -> &'static str {
    match st.to_lowercase().replace([' ', '_', '-'], "").as_str() {
        "success" | "successful" | "succeeded" | "passed" | "ok" => "success",
        "failure" | "failed" | "error" | "errored" | "timedout" | "stopped" | "rejected" | "actionrequired" => "failure",
        "pending" | "running" | "inprogress" | "queued" | "created" | "preparing" | "waitingforresource" | "scheduled" | "notstarted" | "requested" => "pending",
        _ => "neutral",
    }
}
pub fn overall(checks: &[Check]) -> String {
    if checks.is_empty() {
        "none"
    } else if checks.iter().any(|c| c.state == "failure") {
        "failure"
    } else if checks.iter().any(|c| c.state == "pending") {
        "pending"
    } else if checks.iter().all(|c| c.state == "neutral") {
        "neutral"
    } else {
        "success"
    }
    .into()
}

/// Keep each reviewer's latest decisive review (a later plain comment does not erase an approval).
pub fn latest_reviews(all: Vec<Review>) -> Vec<Review> {
    let mut out: Vec<Review> = vec![];
    for r in all {
        if let Some(e) = out.iter_mut().find(|e| e.author == r.author) {
            if r.state != "commented" || e.state == "commented" || e.state == "pending" {
                *e = r;
            }
        } else {
            out.push(r);
        }
    }
    out
}
fn review_state(st: &str) -> &'static str {
    match st.to_uppercase().as_str() {
        "APPROVED" => "approved",
        "CHANGES_REQUESTED" | "REQUEST_CHANGES" => "changes_requested",
        "COMMENTED" | "COMMENT" => "commented",
        _ => "pending",
    }
}

// ---------------------------------------------------------------- info

#[derive(Serialize)]
pub struct HostInfo {
    repo: RepoRef,
    has_token: bool,
}

#[tauri::command(async)]
pub fn hosting_info(path: String) -> Res<HostInfo> {
    let r = resolve(&path)?;
    let has_token = token_get(&r.host).is_some();
    Ok(HostInfo { repo: r, has_token })
}

/// Remember that a self-hosted host speaks a given API ("github" for GitHub Enterprise, "gitlab", "forgejo", ...).
#[tauri::command(async)]
pub fn hosting_set_kind(host: String, kind: String) -> Res<()> {
    Kind::parse(&kind).ok_or("unknown provider kind")?;
    crate::provider::token_set(format!("kind:{}", host.to_lowercase()), kind)
}

#[tauri::command(async)]
pub fn hosting_whoami(kind: String, host: String, org: Option<String>) -> Res<String> {
    let k = Kind::parse(&kind).ok_or("unknown provider")?;
    let host = host.to_lowercase();
    let tok = token_get(&host).ok_or_else(|| format!("No token saved for {host}"))?;
    let root = api_root(k, &host, org.as_deref().unwrap_or(""));
    let api = Api::new(k, Some(&tok));
    Ok(match k {
        Kind::Github | Kind::Forgejo => s(&api.get(&format!("{root}/user"))?, "login"),
        Kind::Gitlab => s(&api.get(&format!("{root}/user"))?, "username"),
        Kind::Bitbucket => s(&api.get(&format!("{root}/user"))?, "display_name"),
        Kind::Azure => s(&api.get(&format!("{root}/_apis/connectionData?api-version=7.1"))?, "authenticatedUser.providerDisplayName"),
    })
}

// ---------------------------------------------------------------- pull requests

fn api_state<'a>(kind: Kind, state: &'a str) -> &'a str {
    match (kind, state) {
        (Kind::Gitlab, "open") => "opened",
        (Kind::Azure, "open") => "active",
        (Kind::Azure, _) => "all",
        (_, st) => st,
    }
}

#[tauri::command(async)]
pub fn pr_list(path: String, state: String) -> Res<Vec<Pr>> {
    let c = ctx(&path)?;
    let k = c.r.kind();
    let st = api_state(k, &state);
    let url = match k {
        Kind::Github => format!("{}/pulls?state={st}&per_page=50", c.base),
        Kind::Forgejo => format!("{}/pulls?state={st}&limit=50", c.base),
        Kind::Gitlab => format!("{}/merge_requests?state={st}&per_page=50&order_by=updated_at", c.base),
        Kind::Bitbucket => {
            let states = match state.as_str() {
                "open" => "state=OPEN",
                "closed" => "state=MERGED&state=DECLINED&state=SUPERSEDED",
                _ => "state=OPEN&state=MERGED&state=DECLINED&state=SUPERSEDED",
            };
            format!("{}/pullrequests?{states}&pagelen=50", c.base)
        }
        Kind::Azure => format!("{}/pullrequests?searchCriteria.status={st}&%24top=50&api-version=7.1", c.base),
    };
    let v = c.api.get(&url)?;
    let mut prs: Vec<Pr> = list_of(&v, if k == Kind::Azure { "value" } else { "values" }).iter().map(|x| pr_map(k, x, &c.r.full)).collect();
    if k == Kind::Azure && state == "closed" {
        prs.retain(|p| p.state != "open");
    }
    Ok(prs)
}

fn pr_url(c: &Ctx, number: i64) -> String {
    match c.r.kind() {
        Kind::Github | Kind::Forgejo => format!("{}/pulls/{number}", c.base),
        Kind::Gitlab => format!("{}/merge_requests/{number}", c.base),
        Kind::Bitbucket => format!("{}/pullrequests/{number}", c.base),
        Kind::Azure => format!("{}/pullrequests/{number}?api-version=7.1", c.base),
    }
}

#[tauri::command(async)]
pub fn pr_get(path: String, number: i64) -> Res<Pr> {
    let c = ctx(&path)?;
    let v = c.api.get(&pr_url(&c, number))?;
    Ok(pr_map(c.r.kind(), &v, &c.r.full))
}

#[tauri::command(async)]
pub fn pr_comments(path: String, number: i64) -> Res<Vec<Comment>> {
    let c = ctx(&path)?;
    let k = c.r.kind();
    let cm = |a: String, bd: String, cr: String| Comment { author: a, body: bd, created: cr };
    Ok(match k {
        Kind::Github | Kind::Forgejo => list_of(&c.api.get(&format!("{}/issues/{number}/comments", c.base))?, "")
            .iter()
            .map(|x| cm(s(x, "user.login"), s(x, "body"), s(x, "created_at")))
            .collect(),
        Kind::Gitlab => list_of(&c.api.get(&format!("{}/merge_requests/{number}/notes?sort=asc&per_page=100", c.base))?, "")
            .iter()
            .filter(|x| !b(x, "system"))
            .map(|x| cm(s(x, "author.username"), s(x, "body"), s(x, "created_at")))
            .collect(),
        Kind::Bitbucket => list_of(&c.api.get(&format!("{}/pullrequests/{number}/comments?pagelen=100", c.base))?, "values")
            .iter()
            .map(|x| cm(s(x, "user.display_name"), s(x, "content.raw"), s(x, "created_on")))
            .collect(),
        Kind::Azure => {
            let v = c.api.get(&format!("{}/pullrequests/{number}/threads?api-version=7.1", c.base))?;
            let mut out = vec![];
            for t in list_of(&v, "value") {
                for x in t["comments"].as_array().cloned().unwrap_or_default() {
                    if s(&x, "commentType") != "system" && !b(&x, "isDeleted") {
                        out.push(cm(s(&x, "author.displayName"), s(&x, "content"), s(&x, "publishedDate")));
                    }
                }
            }
            out
        }
    })
}

#[tauri::command(async)]
pub fn pr_reviews(path: String, number: i64) -> Res<Vec<Review>> {
    let c = ctx(&path)?;
    let rv = |a: String, st: &str, bd: String| Review { author: a, state: st.into(), body: bd };
    Ok(match c.r.kind() {
        Kind::Github | Kind::Forgejo => {
            let v = c.api.get(&format!("{}/pulls/{number}/reviews", c.base))?;
            latest_reviews(list_of(&v, "").iter().filter(|x| s(x, "state").to_uppercase() != "PENDING").map(|x| rv(s(x, "user.login"), review_state(&s(x, "state")), s(x, "body"))).collect())
        }
        Kind::Gitlab => {
            let v = c.api.get(&format!("{}/merge_requests/{number}/approvals", c.base))?;
            v["approved_by"].as_array().cloned().unwrap_or_default().iter().map(|x| rv(s(x, "user.username"), "approved", String::new())).collect()
        }
        Kind::Bitbucket => {
            let v = c.api.get(&pr_url(&c, number))?;
            v["participants"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .iter()
                .filter(|x| s(x, "role") == "REVIEWER")
                .map(|x| rv(s(x, "user.display_name"), if b(x, "approved") { "approved" } else if s(x, "state") == "changes_requested" { "changes_requested" } else { "pending" }, String::new()))
                .collect()
        }
        Kind::Azure => {
            let v = c.api.get(&pr_url(&c, number))?;
            v["reviewers"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .iter()
                .map(|x| {
                    let st = match n(x, "vote") {
                        10 | 5 => "approved",
                        -10 | -5 => "changes_requested",
                        _ => "pending",
                    };
                    rv(s(x, "displayName"), st, String::new())
                })
                .collect()
        }
    })
}

#[tauri::command(async)]
pub fn pr_create(path: String, title: String, body: String, head: String, base: String, draft: bool) -> Res<Pr> {
    let c = ctx(&path)?;
    let k = c.r.kind();
    let v = match k {
        Kind::Github => c.api.send("POST", &format!("{}/pulls", c.base), json!({"title": title, "body": body, "head": head, "base": base, "draft": draft}))?,
        Kind::Forgejo => {
            let t = if draft { format!("WIP: {title}") } else { title };
            c.api.send("POST", &format!("{}/pulls", c.base), json!({"title": t, "body": body, "head": head, "base": base}))?
        }
        Kind::Gitlab => {
            let t = if draft { format!("Draft: {title}") } else { title };
            c.api.send("POST", &format!("{}/merge_requests", c.base), json!({"title": t, "description": body, "source_branch": head, "target_branch": base}))?
        }
        Kind::Bitbucket => c.api.send(
            "POST",
            &format!("{}/pullrequests", c.base),
            json!({"title": title, "description": body, "draft": draft, "source": {"branch": {"name": head}}, "destination": {"branch": {"name": base}}}),
        )?,
        Kind::Azure => c.api.send(
            "POST",
            &format!("{}/pullrequests?api-version=7.1", c.base),
            json!({"title": title, "description": body, "isDraft": draft, "sourceRefName": format!("refs/heads/{head}"), "targetRefName": format!("refs/heads/{base}")}),
        )?,
    };
    Ok(pr_map(k, &v, &c.r.full))
}

#[tauri::command(async)]
pub fn pr_comment(path: String, number: i64, body: String) -> Res<()> {
    let c = ctx(&path)?;
    match c.r.kind() {
        Kind::Github | Kind::Forgejo => c.api.send("POST", &format!("{}/issues/{number}/comments", c.base), json!({"body": body}))?,
        Kind::Gitlab => c.api.send("POST", &format!("{}/merge_requests/{number}/notes", c.base), json!({"body": body}))?,
        Kind::Bitbucket => c.api.send("POST", &format!("{}/pullrequests/{number}/comments", c.base), json!({"content": {"raw": body}}))?,
        Kind::Azure => c.api.send(
            "POST",
            &format!("{}/pullrequests/{number}/threads?api-version=7.1", c.base),
            json!({"comments": [{"parentCommentId": 0, "content": body, "commentType": 1}], "status": 1}),
        )?,
    };
    Ok(())
}

/// Submit a review. `verdict`: approve | request-changes | comment. Unlike a plain comment this
/// records the reviewer's decision, which is what a PR page is usually open for.
/// One HTTP call a review verdict turns into: method, path suffix (`{n}` is the PR number), body.
type ReviewCall = (&'static str, &'static str, Value);

/// The provider-specific meaning of a verdict. Pure, so the spellings and the refusals are testable
/// without a server: a wrong event name is exactly the kind of bug that only shows up live.
fn review_plan(kind: Kind, verdict: &str, body: &str) -> Res<Vec<ReviewCall>> {
    let review = |event: &'static str| vec![("POST", "/pulls/{n}/reviews", json!({ "event": event, "body": body }))];
    let note = ("POST", "/merge_requests/{n}/notes", json!({ "body": body }));
    let approve = ("POST", "/merge_requests/{n}/approve", json!({}));
    Ok(match kind {
        Kind::Github => match verdict {
            "approve" => review("APPROVE"),
            "request-changes" => review("REQUEST_CHANGES"),
            "comment" => review("COMMENT"),
            _ => return Err("Unknown review verdict".into()),
        },
        // Forgejo spells approval APPROVED; the two others match GitHub.
        Kind::Forgejo => match verdict {
            "approve" => review("APPROVED"),
            "request-changes" => review("REQUEST_CHANGES"),
            "comment" => review("COMMENT"),
            _ => return Err("Unknown review verdict".into()),
        },
        // GitLab has approvals, not change requests. Faking one would be worse than saying so.
        Kind::Gitlab => match verdict {
            "approve" if body.is_empty() => vec![approve],
            "approve" => vec![note, approve],
            "comment" => vec![note],
            "request-changes" => {
                return Err("GitLab records approvals, not change requests. Approve it, or post a comment.".into());
            }
            _ => return Err("Unknown review verdict".into()),
        },
        Kind::Bitbucket => {
            let comment = ("POST", "/pullrequests/{n}/comments", json!({ "content": { "raw": body } }));
            let bit_approve = ("POST", "/pullrequests/{n}/approve", json!({}));
            match verdict {
                "approve" if body.is_empty() => vec![bit_approve],
                "approve" => vec![bit_approve, comment],
                "comment" => vec![comment],
                "request-changes" => {
                    return Err("Bitbucket Cloud has no request-changes call. Approve it, or post a comment.".into());
                }
                _ => return Err("Unknown review verdict".into()),
            }
        }
        Kind::Azure => {
            return Err("Submitting a review is not supported for Azure DevOps yet. Open the pull request in the browser."
                .into());
        }
    })
}

#[tauri::command(async)]
pub fn pr_review(path: String, number: i64, verdict: String, body: String) -> Res<()> {
    let c = ctx(&path)?;
    let body = body.trim().to_string();
    for (method, suffix, payload) in review_plan(c.r.kind(), &verdict, &body)? {
        let url = format!("{}{}", c.base, suffix.replace("{n}", &number.to_string()));
        c.api.send(method, &url, payload)?;
    }
    Ok(())
}

/// method: merge | squash | rebase
#[tauri::command(async)]
pub fn pr_merge(path: String, number: i64, method: String) -> Res<String> {
    let c = ctx(&path)?;
    match c.r.kind() {
        Kind::Github => {
            c.api.send("PUT", &format!("{}/pulls/{number}/merge", c.base), json!({"merge_method": method}))?;
        }
        Kind::Forgejo => {
            c.api.send("POST", &format!("{}/pulls/{number}/merge", c.base), json!({"Do": method}))?;
        }
        Kind::Gitlab => {
            if method == "rebase" {
                return Err("GitLab merges with merge commit or squash; pick one of those".into());
            }
            c.api.send("PUT", &format!("{}/merge_requests/{number}/merge", c.base), json!({"squash": method == "squash"}))?;
        }
        Kind::Bitbucket => {
            let strat = match method.as_str() {
                "squash" => "squash",
                "rebase" => "fast_forward",
                _ => "merge_commit",
            };
            c.api.send("POST", &format!("{}/pullrequests/{number}/merge", c.base), json!({"merge_strategy": strat}))?;
        }
        Kind::Azure => {
            let cur = c.api.get(&pr_url(&c, number))?;
            let strat = match method.as_str() {
                "squash" => "squash",
                "rebase" => "rebase",
                _ => "noFastForward",
            };
            c.api.send(
                "PATCH",
                &pr_url(&c, number),
                json!({"status": "completed", "lastMergeSourceCommit": {"commitId": s(&cur, "lastMergeSourceCommit.commitId")}, "completionOptions": {"mergeStrategy": strat}}),
            )?;
        }
    }
    Ok(format!("Merged #{number}"))
}

#[tauri::command(async)]
pub fn pr_close(path: String, number: i64) -> Res<()> {
    let c = ctx(&path)?;
    match c.r.kind() {
        Kind::Github | Kind::Forgejo => c.api.send("PATCH", &pr_url(&c, number), json!({"state": "closed"}))?,
        Kind::Gitlab => c.api.send("PUT", &pr_url(&c, number), json!({"state_event": "close"}))?,
        Kind::Bitbucket => c.api.send("POST", &format!("{}/pullrequests/{number}/decline", c.base), json!({}))?,
        Kind::Azure => c.api.send("PATCH", &pr_url(&c, number), json!({"status": "abandoned"}))?,
    };
    Ok(())
}

// ---------------------------------------------------------------- issues

fn az_proj_web(r: &RepoRef) -> String {
    format!("https://dev.azure.com/{}/{}", enc(&r.org), enc(&r.project))
}
fn az_org_api(r: &RepoRef) -> String {
    format!("https://dev.azure.com/{}/_apis", enc(&r.org))
}
fn issue_map(c: &Ctx, v: &Value) -> Issue {
    match c.r.kind() {
        Kind::Github | Kind::Forgejo => issue_gh(v, &c.r.full),
        Kind::Gitlab => issue_gl(v, &c.r.full),
        Kind::Bitbucket => issue_bb(v, &c.r.full),
        Kind::Azure => issue_az(v, &az_proj_web(&c.r), &c.r.full),
    }
}

#[tauri::command(async)]
pub fn issue_list(path: String, state: String) -> Res<Vec<Issue>> {
    let c = ctx(&path)?;
    let k = c.r.kind();
    let mut out: Vec<Issue> = match k {
        Kind::Github => {
            let v = c.api.get(&format!("{}/issues?state={state}&per_page=50", c.base))?;
            list_of(&v, "").iter().filter(|x| x["pull_request"].is_null()).map(|x| issue_gh(x, &c.r.full)).collect()
        }
        Kind::Forgejo => list_of(&c.api.get(&format!("{}/issues?type=issues&state={state}&limit=50", c.base))?, "").iter().map(|x| issue_gh(x, &c.r.full)).collect(),
        Kind::Gitlab => {
            let st = api_state(k, &state);
            list_of(&c.api.get(&format!("{}/issues?state={st}&per_page=50&order_by=updated_at", c.base))?, "").iter().map(|x| issue_gl(x, &c.r.full)).collect()
        }
        Kind::Bitbucket => list_of(&c.api.get(&format!("{}/issues?pagelen=50&sort=-updated_on", c.base))?, "values").iter().map(|x| issue_bb(x, &c.r.full)).collect(),
        Kind::Azure => {
            let q = format!("Select [System.Id] From WorkItems Where [System.TeamProject] = '{}' Order By [System.ChangedDate] Desc", c.r.project.replace('\'', "''"));
            let ids = c.api.send("POST", &format!("{}/{}/_apis/wit/wiql?%24top=50&api-version=7.1", format!("https://dev.azure.com/{}", enc(&c.r.org)), enc(&c.r.project)), json!({"query": q}))?;
            let ids: Vec<String> = ids["workItems"].as_array().cloned().unwrap_or_default().iter().map(|w| n(w, "id").to_string()).collect();
            if ids.is_empty() {
                vec![]
            } else {
                let v = c.api.get(&format!("{}/wit/workitems?ids={}&api-version=7.1", az_org_api(&c.r), ids.join(",")))?;
                list_of(&v, "value").iter().map(|x| issue_az(x, &az_proj_web(&c.r), &c.r.full)).collect()
            }
        }
    };
    if matches!(k, Kind::Bitbucket | Kind::Azure) && state != "all" {
        out.retain(|i| i.state == state);
    }
    Ok(out)
}

#[tauri::command(async)]
pub fn issue_get(path: String, number: i64) -> Res<Issue> {
    let c = ctx(&path)?;
    let url = match c.r.kind() {
        Kind::Github | Kind::Forgejo => format!("{}/issues/{number}", c.base),
        Kind::Gitlab => format!("{}/issues/{number}", c.base),
        Kind::Bitbucket => format!("{}/issues/{number}", c.base),
        Kind::Azure => format!("{}/wit/workitems/{number}?api-version=7.1", az_org_api(&c.r)),
    };
    let v = c.api.get(&url)?;
    Ok(issue_map(&c, &v))
}

#[tauri::command(async)]
pub fn issue_comments(path: String, number: i64) -> Res<Vec<Comment>> {
    let c = ctx(&path)?;
    let cm = |a: String, bd: String, cr: String| Comment { author: a, body: bd, created: cr };
    Ok(match c.r.kind() {
        Kind::Github | Kind::Forgejo => list_of(&c.api.get(&format!("{}/issues/{number}/comments", c.base))?, "").iter().map(|x| cm(s(x, "user.login"), s(x, "body"), s(x, "created_at"))).collect(),
        Kind::Gitlab => list_of(&c.api.get(&format!("{}/issues/{number}/notes?sort=asc&per_page=100", c.base))?, "")
            .iter()
            .filter(|x| !b(x, "system"))
            .map(|x| cm(s(x, "author.username"), s(x, "body"), s(x, "created_at")))
            .collect(),
        Kind::Bitbucket => list_of(&c.api.get(&format!("{}/issues/{number}/comments?pagelen=100", c.base))?, "values")
            .iter()
            .map(|x| cm(s(x, "user.display_name"), s(x, "content.raw"), s(x, "created_on")))
            .collect(),
        Kind::Azure => {
            let v = c.api.get(&format!("https://dev.azure.com/{}/{}/_apis/wit/workItems/{number}/comments?api-version=7.1-preview.4", enc(&c.r.org), enc(&c.r.project)))?;
            v["comments"].as_array().cloned().unwrap_or_default().iter().map(|x| cm(s(x, "createdBy.displayName"), s(x, "text"), s(x, "createdDate"))).collect()
        }
    })
}

#[tauri::command(async)]
pub fn issue_create(path: String, title: String, body: String) -> Res<Issue> {
    let c = ctx(&path)?;
    let v = match c.r.kind() {
        Kind::Github | Kind::Forgejo => c.api.send("POST", &format!("{}/issues", c.base), json!({"title": title, "body": body}))?,
        Kind::Gitlab => c.api.send("POST", &format!("{}/issues", c.base), json!({"title": title, "description": body}))?,
        Kind::Bitbucket => c.api.send("POST", &format!("{}/issues", c.base), json!({"title": title, "content": {"raw": body}}))?,
        Kind::Azure => {
            let patch = json!([{"op": "add", "path": "/fields/System.Title", "value": title}, {"op": "add", "path": "/fields/System.Description", "value": body}]);
            c.api.call(
                "POST",
                &format!("https://dev.azure.com/{}/{}/_apis/wit/workitems/%24Task?api-version=7.1", enc(&c.r.org), enc(&c.r.project)),
                Some(Body::Raw(patch.to_string(), "application/json-patch+json")),
            )?
        }
    };
    Ok(issue_map(&c, &v))
}

#[tauri::command(async)]
pub fn issue_comment(path: String, number: i64, body: String) -> Res<()> {
    let c = ctx(&path)?;
    match c.r.kind() {
        Kind::Github | Kind::Forgejo => c.api.send("POST", &format!("{}/issues/{number}/comments", c.base), json!({"body": body}))?,
        Kind::Gitlab => c.api.send("POST", &format!("{}/issues/{number}/notes", c.base), json!({"body": body}))?,
        Kind::Bitbucket => c.api.send("POST", &format!("{}/issues/{number}/comments", c.base), json!({"content": {"raw": body}}))?,
        Kind::Azure => c.api.send(
            "POST",
            &format!("https://dev.azure.com/{}/{}/_apis/wit/workItems/{number}/comments?api-version=7.1-preview.4", enc(&c.r.org), enc(&c.r.project)),
            json!({"text": body}),
        )?,
    };
    Ok(())
}

#[tauri::command(async)]
pub fn issue_close(path: String, number: i64) -> Res<()> {
    let c = ctx(&path)?;
    match c.r.kind() {
        Kind::Github | Kind::Forgejo => c.api.send("PATCH", &format!("{}/issues/{number}", c.base), json!({"state": "closed"}))?,
        Kind::Gitlab => c.api.send("PUT", &format!("{}/issues/{number}", c.base), json!({"state_event": "close"}))?,
        Kind::Bitbucket => c.api.send("PUT", &format!("{}/issues/{number}", c.base), json!({"state": "closed"}))?,
        Kind::Azure => c.api.call(
            "PATCH",
            &format!("{}/wit/workitems/{number}?api-version=7.1", az_org_api(&c.r)),
            Some(Body::Raw(json!([{"op": "add", "path": "/fields/System.State", "value": "Closed"}]).to_string(), "application/json-patch+json")),
        )?,
    };
    Ok(())
}

// ---------------------------------------------------------------- CI

#[tauri::command(async)]
pub fn ci_status(path: String, sha: String) -> Res<CiStatus> {
    let c = ctx(&path)?;
    let sha = enc(&sha);
    let mut checks: Vec<Check> = vec![];
    match c.r.kind() {
        Kind::Github => {
            if let Ok(v) = c.api.get(&format!("{}/commits/{sha}/check-runs?per_page=100", c.base)) {
                for r in v["check_runs"].as_array().cloned().unwrap_or_default() {
                    let st = if s(&r, "status") != "completed" { "pending" } else { ci_state(&s(&r, "conclusion")) };
                    checks.push(Check { name: s(&r, "name"), state: st.into(), url: s(&r, "html_url") });
                }
            }
            let v = c.api.get(&format!("{}/commits/{sha}/status", c.base))?;
            for r in v["statuses"].as_array().cloned().unwrap_or_default() {
                checks.push(Check { name: s(&r, "context"), state: ci_state(&s(&r, "state")).into(), url: s(&r, "target_url") });
            }
        }
        Kind::Forgejo => {
            let v = c.api.get(&format!("{}/commits/{sha}/status", c.base))?;
            for r in v["statuses"].as_array().cloned().unwrap_or_default() {
                let st = if s(&r, "status").is_empty() { s(&r, "state") } else { s(&r, "status") };
                checks.push(Check { name: s(&r, "context"), state: ci_state(&st).into(), url: s(&r, "target_url") });
            }
        }
        Kind::Gitlab => {
            let v = c.api.get(&format!("{}/repository/commits/{sha}/statuses?per_page=100", c.base))?;
            for r in list_of(&v, "") {
                let st = if s(&r, "status") == "canceled" || s(&r, "status") == "skipped" { "neutral".to_string() } else { s(&r, "status") };
                checks.push(Check { name: s(&r, "name"), state: ci_state(&st).into(), url: s(&r, "target_url") });
            }
        }
        Kind::Bitbucket => {
            let v = c.api.get(&format!("{}/commit/{sha}/statuses?pagelen=50", c.base))?;
            for r in list_of(&v, "values") {
                checks.push(Check { name: s(&r, "name"), state: ci_state(&s(&r, "state")).into(), url: s(&r, "url") });
            }
        }
        Kind::Azure => {
            let v = c.api.get(&format!("{}/commits/{sha}/statuses?api-version=7.1", c.base))?;
            for r in list_of(&v, "value") {
                checks.push(Check { name: s(&r, "context.name"), state: ci_state(&s(&r, "state")).into(), url: s(&r, "targetUrl") });
            }
        }
    }
    Ok(CiStatus { overall: overall(&checks), checks })
}

// ---------------------------------------------------------------- OAuth device flow

#[derive(Serialize)]
pub struct DeviceStart {
    device_code: String,
    user_code: String,
    verification_uri: String,
    interval: i64,
    expires_in: i64,
}
#[derive(Serialize)]
pub struct DevicePoll {
    /// pending | slow_down | done | error
    status: String,
    message: String,
}

fn form(fields: &[(&str, &str)]) -> Body {
    Body::Raw(fields.iter().map(|(k, v)| format!("{}={}", enc(k), enc(v))).collect::<Vec<_>>().join("&"), "application/x-www-form-urlencoded")
}
fn oauth_urls(kind: Kind, host: &str) -> Res<(String, String, &'static str)> {
    match kind {
        Kind::Github => Ok(("https://github.com/login/device/code".into(), "https://github.com/login/oauth/access_token".into(), "repo read:org")),
        Kind::Gitlab => Ok((format!("https://{host}/oauth/authorize_device"), format!("https://{host}/oauth/token"), "api")),
        _ => Err("Device login is available for GitHub and GitLab. Use a personal access token for this provider.".into()),
    }
}

/// Start device login. client_id is the OAuth app's client id (register a GitHub OAuth App / GitLab application
/// with device flow enabled); it is stored by the UI, not baked into the binary.
#[tauri::command(async)]
pub fn oauth_start(kind: String, host: String, client_id: String) -> Res<DeviceStart> {
    let k = Kind::parse(&kind).ok_or("unknown provider")?;
    let host = host.to_lowercase();
    let (dev, _, scope) = oauth_urls(k, &host)?;
    if client_id.trim().is_empty() {
        return Err("Enter the OAuth client id first".into());
    }
    let v = Api::new(k, None).call("POST", &dev, Some(form(&[("client_id", client_id.trim()), ("scope", scope)])))?;
    if !s(&v, "error").is_empty() {
        return Err(format!("{}: {}", s(&v, "error"), s(&v, "error_description")));
    }
    Ok(DeviceStart {
        device_code: s(&v, "device_code"),
        user_code: s(&v, "user_code"),
        verification_uri: if s(&v, "verification_uri_complete").is_empty() { s(&v, "verification_uri") } else { s(&v, "verification_uri_complete") },
        interval: n(&v, "interval").max(5),
        expires_in: n(&v, "expires_in"),
    })
}

#[tauri::command(async)]
pub fn oauth_poll(kind: String, host: String, client_id: String, device_code: String) -> Res<DevicePoll> {
    let k = Kind::parse(&kind).ok_or("unknown provider")?;
    let host = host.to_lowercase();
    let (_, tok_url, _) = oauth_urls(k, &host)?;
    let r = Api::new(k, None).call(
        "POST",
        &tok_url,
        Some(form(&[("client_id", client_id.trim()), ("device_code", &device_code), ("grant_type", "urn:ietf:params:oauth:grant-type:device_code")])),
    );
    let pend = |st: &str| Ok(DevicePoll { status: st.into(), message: String::new() });
    match r {
        Ok(v) => {
            if !s(&v, "access_token").is_empty() {
                crate::provider::token_set(host, s(&v, "access_token"))?;
                return Ok(DevicePoll { status: "done".into(), message: String::new() });
            }
            match s(&v, "error").as_str() {
                "authorization_pending" => pend("pending"),
                "slow_down" => pend("slow_down"),
                e => Ok(DevicePoll { status: "error".into(), message: format!("{e} {}", s(&v, "error_description")) }),
            }
        }
        Err(e) if e.contains("authorization_pending") => pend("pending"),
        Err(e) if e.contains("slow_down") => pend("slow_down"),
        Err(e) => Ok(DevicePoll { status: "error".into(), message: e }),
    }
}

/// Open an https URL in the default browser.
#[tauri::command(async)]
pub fn hosting_open_url(url: String) -> Res<()> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Only web links can be opened".into());
    }
    #[cfg(windows)]
    let r = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", &url]).spawn();
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(&url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(&url).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- repo listing (all providers)

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Repo {
    pub name: String,
    pub full_name: String,
    pub clone_url: String,
    pub private: bool,
    pub description: String,
    pub updated: String,
}

/// kind: github | forgejo | gitlab | bitbucket | azure. base: server URL (forgejo/gitlab) or https://dev.azure.com/ORG (azure).
#[tauri::command(async)]
pub fn list_repos_x(kind: String, base: String) -> Res<Vec<Repo>> {
    let k = Kind::parse(&kind).ok_or("unknown provider")?;
    match k {
        Kind::Github | Kind::Forgejo => {
            let v = serde_json::to_value(crate::provider::list_repos(kind, base)?).map_err(|e| e.to_string())?;
            serde_json::from_value(v).map_err(|e| e.to_string())
        }
        Kind::Gitlab => {
            let web = if base.trim().len() < 9 { "https://gitlab.com".to_string() } else { base.trim().trim_end_matches('/').to_string() };
            let host = host_of(&web).ok_or("Enter the server address, like https://gitlab.example.com")?;
            let tok = token_get(&host).ok_or_else(|| format!("Add an access token for {host} first"))?;
            let api = Api::new(k, Some(&tok));
            let mut out = vec![];
            for page in 1..=20 {
                let v = api.get(&format!("{web}/api/v4/projects?membership=true&simple=true&order_by=last_activity_at&per_page=100&page={page}"))?;
                let arr = list_of(&v, "");
                out.extend(arr.iter().map(|r| Repo {
                    name: s(r, "name"),
                    full_name: s(r, "path_with_namespace"),
                    clone_url: s(r, "http_url_to_repo"),
                    private: s(r, "visibility") != "public",
                    description: s(r, "description"),
                    updated: s(r, "last_activity_at"),
                }));
                if arr.len() < 100 {
                    break;
                }
            }
            Ok(out)
        }
        Kind::Bitbucket => {
            let tok = token_get("bitbucket.org").ok_or("Add an app password (username:app_password) for bitbucket.org first")?;
            let api = Api::new(k, Some(&tok));
            let mut url = Some("https://api.bitbucket.org/2.0/repositories?role=member&pagelen=100&sort=-updated_on".to_string());
            let mut out = vec![];
            let mut pages = 0;
            while let Some(u) = url.take() {
                let v = api.get(&u)?;
                for r in list_of(&v, "values") {
                    let clone = r["links"]["clone"].as_array().and_then(|a| a.iter().find(|c| s(c, "name") == "https")).map(|c| s(c, "href")).unwrap_or_default();
                    // Bitbucket embeds the username in the https clone URL; strip it so the stored token authenticates.
                    let clone = match (clone.find("://"), clone.find('@')) {
                        (Some(i), Some(j)) if j > i => format!("{}{}", &clone[..i + 3], &clone[j + 1..]),
                        _ => clone,
                    };
                    out.push(Repo {
                        name: s(&r, "name"),
                        full_name: s(&r, "full_name"),
                        clone_url: clone,
                        private: b(&r, "is_private"),
                        description: s(&r, "description"),
                        updated: s(&r, "updated_on"),
                    });
                }
                pages += 1;
                let next = s(&v, "next");
                if !next.is_empty() && pages < 20 {
                    url = Some(next);
                }
            }
            Ok(out)
        }
        Kind::Azure => {
            let base = base.trim().trim_end_matches('/').to_string();
            if !base.starts_with("https://dev.azure.com/") {
                return Err("Enter https://dev.azure.com/YOUR-ORGANIZATION".into());
            }
            let tok = token_get("dev.azure.com").ok_or("Add a personal access token for dev.azure.com first")?;
            let v = Api::new(k, Some(&tok)).get(&format!("{base}/_apis/git/repositories?api-version=7.1"))?;
            Ok(list_of(&v, "value")
                .iter()
                .map(|r| Repo {
                    name: s(r, "name"),
                    full_name: format!("{}/{}", s(r, "project.name"), s(r, "name")),
                    clone_url: s(r, "remoteUrl"),
                    private: s(r, "project.visibility") != "public",
                    description: String::new(),
                    updated: String::new(),
                })
                .collect())
        }
    }
}

// ---------------------------------------------------------------- Launchpad

#[derive(Deserialize, Clone)]
pub struct Account {
    pub kind: String,
    pub host: String,
    pub org: Option<String>,
}
#[derive(Serialize, Clone, Debug)]
pub struct LpItem {
    /// pr | review | issue
    pub kind: String,
    pub provider: String,
    pub host: String,
    pub repo: String,
    pub number: i64,
    pub title: String,
    pub url: String,
    pub updated: String,
    pub author: String,
}
#[derive(Serialize, Default)]
pub struct Launchpad {
    items: Vec<LpItem>,
    repos: Vec<Repo>,
    errors: Vec<String>,
}

fn lp(kind: &str, a: &Account, repo: String, number: i64, title: String, url: String, updated: String, author: String) -> LpItem {
    LpItem { kind: kind.into(), provider: a.kind.clone(), host: a.host.clone(), repo, number, title, url, updated, author }
}

fn launchpad_one(a: &Account) -> Res<(Vec<LpItem>, Vec<Repo>)> {
    let k = Kind::parse(&a.kind).ok_or("unknown provider")?;
    let host = a.host.to_lowercase();
    let tok = token_get(&host).ok_or("no token saved")?;
    let org = a.org.clone().unwrap_or_default();
    let root = api_root(k, &host, &org);
    let api = Api::new(k, Some(&tok));
    let mut items = vec![];
    match k {
        Kind::Github => {
            for (kind, q) in [("pr", "is:open is:pr author:@me"), ("review", "is:open is:pr review-requested:@me"), ("issue", "is:open is:issue assignee:@me")] {
                let v = api.get(&format!("{root}/search/issues?q={}&per_page=50&sort=updated", enc(q)))?;
                for x in v["items"].as_array().cloned().unwrap_or_default() {
                    let repo = s(&x, "repository_url").rsplit("/repos/").next().unwrap_or("").to_string();
                    items.push(lp(kind, a, repo, n(&x, "number"), s(&x, "title"), s(&x, "html_url"), s(&x, "updated_at"), s(&x, "user.login")));
                }
            }
        }
        Kind::Gitlab => {
            let uid = n(&api.get(&format!("{root}/user"))?, "id");
            let qs = [("pr", format!("merge_requests?scope=created_by_me&state=opened&per_page=50")), ("review", format!("merge_requests?scope=all&reviewer_id={uid}&state=opened&per_page=50")), ("issue", "issues?scope=assigned_to_me&state=opened&per_page=50".into())];
            for (kind, q) in qs {
                for x in list_of(&api.get(&format!("{root}/{q}"))?, "") {
                    let r = s(&x, "references.full");
                    let repo = r.split(|c| c == '!' || c == '#').next().unwrap_or("").to_string();
                    items.push(lp(kind, a, repo, n(&x, "iid"), s(&x, "title"), s(&x, "web_url"), s(&x, "updated_at"), s(&x, "author.username")));
                }
            }
        }
        Kind::Forgejo => {
            for (kind, q) in [("pr", "type=pulls&created=true"), ("review", "type=pulls&review_requested=true"), ("issue", "type=issues&assigned=true")] {
                for x in list_of(&api.get(&format!("{root}/repos/issues/search?state=open&limit=50&{q}"))?, "") {
                    items.push(lp(kind, a, s(&x, "repository.full_name"), n(&x, "number"), s(&x, "title"), s(&x, "html_url"), s(&x, "updated_at"), s(&x, "user.login")));
                }
            }
        }
        Kind::Bitbucket => {
            let uuid = s(&api.get(&format!("{root}/user"))?, "uuid");
            let v = api.get(&format!("{root}/pullrequests/{}?state=OPEN&pagelen=50", enc(&uuid)))?;
            for x in list_of(&v, "values") {
                items.push(lp("pr", a, s(&x, "destination.repository.full_name"), n(&x, "id"), s(&x, "title"), s(&x, "links.html.href"), s(&x, "updated_on"), s(&x, "author.display_name")));
            }
        }
        Kind::Azure => {
            if org.is_empty() {
                return Err("set the organization name for this Azure DevOps account".into());
            }
            let me = s(&api.get(&format!("{root}/_apis/connectionData?api-version=7.1"))?, "authenticatedUser.id");
            for (kind, key) in [("pr", "creatorId"), ("review", "reviewerId")] {
                let v = api.get(&format!("{root}/_apis/git/pullrequests?searchCriteria.status=active&searchCriteria.{key}={me}&%24top=50&api-version=7.1"))?;
                for x in list_of(&v, "value") {
                    let p = pr_az(&x, "");
                    items.push(lp(kind, a, format!("{}/{}", s(&x, "repository.project.name"), s(&x, "repository.name")), p.number, p.title, p.url, p.updated, p.author));
                }
            }
        }
    }
    let base = match k {
        Kind::Forgejo | Kind::Gitlab => format!("https://{host}"),
        Kind::Azure => format!("https://dev.azure.com/{}", org),
        _ => String::new(),
    };
    let repos = list_repos_x(a.kind.clone(), base).unwrap_or_default();
    Ok((items, repos))
}

/// Everything that needs me across the connected accounts: my open PRs, review requests, assigned issues, my repos.
#[tauri::command(async)]
pub fn launchpad(accounts: Vec<Account>) -> Launchpad {
    let results: Vec<(Account, Res<(Vec<LpItem>, Vec<Repo>)>)> = std::thread::scope(|sc| {
        let hs: Vec<_> = accounts.iter().map(|a| sc.spawn(move || (a.clone(), launchpad_one(a)))).collect();
        hs.into_iter().filter_map(|h| h.join().ok()).collect()
    });
    let mut out = Launchpad::default();
    for (a, r) in results {
        match r {
            Ok((i, rp)) => {
                out.items.extend(i);
                out.repos.extend(rp);
            }
            Err(e) => out.errors.push(format!("{}: {e}", a.host)),
        }
    }
    out.items.sort_by(|x, y| y.updated.cmp(&x.updated));
    out
}

// ---------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;

    /// The review event names differ per provider, and getting one wrong only shows up live, so
    /// the mapping is a pure function and checked here rather than against a real server.
    #[test]
    fn review_verdicts_map_per_provider() {
        let event = |k: Kind, v: &str, b: &str| review_plan(k, v, b).map(|calls| {
            calls
                .iter()
                .map(|(m, p, b)| (m.to_string(), p.to_string(), b.get("event").and_then(|e| e.as_str()).map(str::to_string)))
                .collect::<Vec<_>>()
        });
        assert_eq!(
            event(Kind::Github, "approve", "hi").unwrap()[0].2.as_deref(),
            Some("APPROVE")
        );
        assert_eq!(
            event(Kind::Github, "request-changes", "").unwrap()[0].2.as_deref(),
            Some("REQUEST_CHANGES")
        );
        assert_eq!(event(Kind::Github, "comment", "x").unwrap()[0].2.as_deref(), Some("COMMENT"));
        // Forgejo is the odd one: approval is APPROVED, not APPROVE.
        assert_eq!(
            event(Kind::Forgejo, "approve", "").unwrap()[0].2.as_deref(),
            Some("APPROVED")
        );
        assert!(event(Kind::Github, "approvee", "").is_err());
        assert!(event(Kind::Forgejo, "looks-good", "").is_err());
    }

    #[test]
    fn review_calls_match_each_providers_api() {
        let paths = |k: Kind, v: &str, b: &str| {
            review_plan(k, v, b).unwrap().into_iter().map(|(m, p, _)| format!("{m} {p}")).collect::<Vec<_>>()
        };
        assert_eq!(paths(Kind::Github, "comment", "x"), ["POST /pulls/{n}/reviews"]);
        // GitLab: a comment is a note; approval is its own call, and the note goes first.
        assert_eq!(paths(Kind::Gitlab, "comment", "x"), ["POST /merge_requests/{n}/notes"]);
        assert_eq!(
            paths(Kind::Gitlab, "approve", "x"),
            ["POST /merge_requests/{n}/notes", "POST /merge_requests/{n}/approve"]
        );
        assert_eq!(paths(Kind::Gitlab, "approve", ""), ["POST /merge_requests/{n}/approve"]);
        assert_eq!(
            paths(Kind::Bitbucket, "approve", "x"),
            ["POST /pullrequests/{n}/approve", "POST /pullrequests/{n}/comments"]
        );
        assert_eq!(paths(Kind::Bitbucket, "comment", "x"), ["POST /pullrequests/{n}/comments"]);
    }

    /// A provider that cannot express a verdict must say so, not quietly do something else.
    #[test]
    fn review_refusals_are_explicit() {
        assert!(review_plan(Kind::Gitlab, "request-changes", "x").unwrap_err().contains("change requests"));
        assert!(review_plan(Kind::Gitlab, "request-changes", "x").unwrap_err().contains("Approve"));
        assert!(review_plan(Kind::Bitbucket, "request-changes", "x").unwrap_err().contains("comment"));
        assert!(review_plan(Kind::Azure, "approve", "x").unwrap_err().contains("Azure"));
    }

    #[test]
    fn parse_urls() {
        let p = parse_remote("git@github.com:me/proj.git").unwrap();
        assert_eq!((p.host.as_str(), p.path.as_str(), p.scheme.as_str()), ("github.com", "me/proj", "ssh"));
        let p = parse_remote("https://user@GitLab.example.com:8443/a/b/c.git").unwrap();
        assert_eq!((p.host.as_str(), p.path.as_str()), ("gitlab.example.com:8443", "a/b/c"));
        let p = parse_remote("ssh://git@git.hydrasoftware.dev:2222/me/x").unwrap();
        assert_eq!((p.host.as_str(), p.path.as_str()), ("git.hydrasoftware.dev", "me/x"));
        assert!(parse_remote("C:\\repos\\x").is_none());
        assert!(parse_remote("/home/me/x").is_none());
        assert!(parse_remote("ftp://x/y").is_none());
    }

    #[test]
    fn classify_hosts() {
        assert_eq!(classify("github.com"), Kind::Github);
        assert_eq!(classify("gitlab.com"), Kind::Gitlab);
        assert_eq!(classify("gitlab.corp.io"), Kind::Gitlab);
        assert_eq!(classify("bitbucket.org"), Kind::Bitbucket);
        assert_eq!(classify("ssh.dev.azure.com"), Kind::Azure);
        assert_eq!(classify("acme.visualstudio.com"), Kind::Azure);
        assert_eq!(classify("git.hydrasoftware.dev"), Kind::Forgejo);
        assert_eq!(classify("codeberg.org"), Kind::Forgejo);
    }

    #[test]
    fn repo_refs() {
        let r = repo_ref("https://github.com/me/proj.git", None).unwrap();
        assert_eq!((r.kind, r.owner.as_str(), r.name.as_str(), r.full.as_str()), ("github", "me", "proj", "me/proj"));
        let r = repo_ref("git@gitlab.com:grp/sub/proj.git", None).unwrap();
        assert_eq!((r.owner.as_str(), r.name.as_str(), r.full.as_str()), ("grp/sub", "proj", "grp/sub/proj"));
        let r = repo_ref("https://org@dev.azure.com/org/My%20Proj/_git/repo", None).unwrap();
        assert_eq!((r.org.as_str(), r.project.as_str(), r.name.as_str(), r.host.as_str()), ("org", "My Proj", "repo", "dev.azure.com"));
        let r = repo_ref("git@ssh.dev.azure.com:v3/org/proj/repo", None).unwrap();
        assert_eq!((r.org.as_str(), r.project.as_str(), r.name.as_str()), ("org", "proj", "repo"));
        let r = repo_ref("https://acme.visualstudio.com/DefaultCollection/proj/_git/repo", None).unwrap();
        assert_eq!((r.org.as_str(), r.project.as_str(), r.name.as_str()), ("acme", "proj", "repo"));
        let r = repo_ref("https://git.example.com/a/b", Some(Kind::Github)).unwrap();
        assert_eq!(r.kind, "github");
        assert!(repo_ref("https://github.com/onlyone", None).is_err());
    }

    #[test]
    fn encode_decode() {
        assert_eq!(enc("a b/c@d"), "a%20b%2Fc%40d");
        assert_eq!(dec("My%20Proj"), "My Proj");
        assert_eq!(dec("100%"), "100%");
        assert_eq!(dec("%zz"), "%zz");
    }

    #[test]
    fn map_github_pr() {
        let v = json!({"number": 7, "title": "Fix", "state": "closed", "merged_at": "2026-01-01T00:00:00Z", "user": {"login": "ann"},
            "head": {"ref": "feat"}, "base": {"ref": "main"}, "html_url": "u", "draft": false, "comments": 3});
        let p = pr_gh(&v, "o/r");
        assert_eq!((p.number, p.state.as_str(), p.author.as_str(), p.source.as_str(), p.target.as_str(), p.comments), (7, "merged", "ann", "feat", "main", 3));
        let v = json!({"number": 8, "title": "WIP: x", "state": "open", "merged": false});
        let p = pr_gh(&v, "o/r");
        assert_eq!((p.state.as_str(), p.draft), ("open", true));
    }

    #[test]
    fn map_other_prs() {
        let g = pr_gl(&json!({"iid": 3, "state": "opened", "author": {"username": "bo"}, "source_branch": "a", "target_branch": "b", "web_url": "w", "draft": true, "user_notes_count": 2}), "g/p");
        assert_eq!((g.number, g.state.as_str(), g.author.as_str(), g.draft, g.comments), (3, "open", "bo", true, 2));
        let bb = pr_bb(&json!({"id": 4, "state": "DECLINED", "author": {"display_name": "Cy"}, "source": {"branch": {"name": "x"}}, "destination": {"branch": {"name": "main"}}, "links": {"html": {"href": "h"}}}), "w/r");
        assert_eq!((bb.state.as_str(), bb.source.as_str(), bb.target.as_str(), bb.url.as_str()), ("closed", "x", "main", "h"));
        let az = pr_az(&json!({"pullRequestId": 9, "status": "completed", "createdBy": {"displayName": "Di"}, "sourceRefName": "refs/heads/f", "targetRefName": "refs/heads/main", "repository": {"webUrl": "https://dev.azure.com/o/p/_git/r"}}), "o/p/r");
        assert_eq!((az.state.as_str(), az.source.as_str(), az.url.as_str()), ("merged", "f", "https://dev.azure.com/o/p/_git/r/pullrequest/9"));
    }

    #[test]
    fn map_issues() {
        let i = issue_gh(&json!({"number": 1, "state": "open", "title": "t", "user": {"login": "a"}, "labels": [{"name": "bug"}, {"name": "ui"}]}), "o/r");
        assert_eq!((i.state.as_str(), i.labels.clone()), ("open", vec!["bug".to_string(), "ui".to_string()]));
        let i = issue_gl(&json!({"iid": 2, "state": "closed", "labels": ["x"]}), "o/r");
        assert_eq!((i.state.as_str(), i.labels.len()), ("closed", 1));
        let i = issue_bb(&json!({"id": 3, "state": "on hold"}), "o/r");
        assert_eq!(i.state, "open");
        let i = issue_az(&json!({"id": 5, "fields": {"System.Title": "T", "System.State": "Done", "System.Tags": "a; b", "System.CreatedBy": {"displayName": "Z"}}}), "https://dev.azure.com/o/p", "r");
        assert_eq!((i.title.as_str(), i.state.as_str(), i.labels.len(), i.author.as_str(), i.url.as_str()), ("T", "closed", 2, "Z", "https://dev.azure.com/o/p/_workitems/edit/5"));
    }

    #[test]
    fn ci() {
        assert_eq!(ci_state("SUCCESSFUL"), "success");
        assert_eq!(ci_state("in_progress"), "pending");
        assert_eq!(ci_state("failed"), "failure");
        assert_eq!(ci_state("skipped"), "neutral");
        let ck = |s: &str| Check { name: "x".into(), state: s.into(), url: String::new() };
        assert_eq!(overall(&[]), "none");
        assert_eq!(overall(&[ck("success"), ck("pending")]), "pending");
        assert_eq!(overall(&[ck("success"), ck("failure"), ck("pending")]), "failure");
        assert_eq!(overall(&[ck("success"), ck("neutral")]), "success");
    }

    #[test]
    fn reviews() {
        let r = |a: &str, s: &str| Review { author: a.into(), state: s.into(), body: String::new() };
        let out = latest_reviews(vec![r("a", "changes_requested"), r("a", "approved"), r("a", "commented"), r("b", "commented")]);
        assert_eq!(out, vec![r("a", "approved"), r("b", "commented")]);
        assert_eq!(review_state("REQUEST_CHANGES"), "changes_requested");
    }

    #[test]
    fn auth_headers() {
        assert_eq!(auth_value(Kind::Github, "t"), "Bearer t");
        assert_eq!(auth_value(Kind::Forgejo, "t"), "token t");
        assert!(auth_value(Kind::Bitbucket, "u:p").starts_with("Basic "));
        assert_eq!(auth_value(Kind::Bitbucket, "tok"), "Bearer tok");
        assert_eq!(auth_value(Kind::Azure, "pat"), format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(":pat")));
    }
}
