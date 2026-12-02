//! Issue-tracker integrations (Jira Cloud REST v3, Linear GraphQL).
//! Secrets live only in the OS keychain (`tracker:jira:<host>`, `tracker:linear`); the UI keeps the non-secret
//! site/email in localStorage and passes them with each call. Tokens are never logged or returned.

use crate::cli::Res;
use crate::provider::{token_delete, token_get, token_set};
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Deserialize, Clone)]
pub struct Cfg {
    /// "jira" | "linear"
    pub kind: String,
    /// Jira site, e.g. `acme.atlassian.net` or `https://acme.atlassian.net`. Ignored for Linear.
    #[serde(default)]
    pub site: String,
    /// Jira account email. Ignored for Linear.
    #[serde(default)]
    pub email: String,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct TIssue {
    pub tracker: String,
    pub key: String,
    pub title: String,
    pub status: String,
    /// "todo" | "progress" | "done"
    pub status_type: String,
    pub url: String,
    pub assignee: String,
    pub updated: String,
    pub description: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct TTransition {
    pub id: String,
    pub name: String,
    pub status_type: String,
}

// ---------------------------------------------------------------- validation

/// Normalise a Jira site to a bare lowercase host. Only https and plain host characters are accepted.
pub fn norm_site(site: &str) -> Res<String> {
    let s = site.trim();
    let s = s.strip_prefix("https://").unwrap_or(s);
    if s.starts_with("http://") {
        return Err("Jira sites must use https".into());
    }
    let host = s.trim_end_matches('/');
    let ok = !host.is_empty()
        && host.len() <= 253
        && host.contains('.')
        && !host.starts_with('.')
        && !host.starts_with('-')
        && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    if !ok {
        return Err("Enter the site like your-team.atlassian.net".into());
    }
    Ok(host.to_lowercase())
}

/// `ABC-123`: letters/digits project key, dash, number.
pub fn valid_key(key: &str) -> bool {
    let Some((p, n)) = key.rsplit_once('-') else { return false };
    let mut pc = p.chars();
    matches!(pc.next(), Some(c) if c.is_ascii_uppercase())
        && p.len() >= 2
        && p.len() <= 20
        && p.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        && !n.is_empty()
        && n.len() <= 9
        && n.chars().all(|c| c.is_ascii_digit())
}

fn need_key(key: &str) -> Res<String> {
    let k = key.trim().to_uppercase();
    if valid_key(&k) { Ok(k) } else { Err(format!("'{key}' is not an issue key like ABC-123")) }
}

/// Escape text for a double-quoted JQL string literal.
pub fn jql_escape(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 2);
    for c in s.chars() {
        match c {
            '\\' => o.push_str("\\\\"),
            '"' => o.push_str("\\\""),
            '\n' | '\r' | '\t' => o.push(' '),
            c if c.is_control() => {}
            c => o.push(c),
        }
    }
    o
}

fn keyring_name(c: &Cfg) -> Res<String> {
    match c.kind.as_str() {
        "jira" => Ok(format!("tracker:jira:{}", norm_site(&c.site)?)),
        "linear" => Ok("tracker:linear".into()),
        _ => Err("unknown tracker".into()),
    }
}

fn status_type_jira(cat: &str) -> &'static str {
    match cat {
        "new" => "todo",
        "done" => "done",
        _ => "progress",
    }
}
fn status_type_linear(t: &str) -> &'static str {
    match t {
        "triage" | "backlog" | "unstarted" => "todo",
        "completed" | "canceled" => "done",
        _ => "progress",
    }
}

// ---------------------------------------------------------------- mapping

fn s(v: &Value) -> String {
    v.as_str().unwrap_or("").to_string()
}

/// Flatten an Atlassian Document Format node to plain text.
pub fn adf_text(v: &Value) -> String {
    match v {
        Value::String(x) => x.clone(),
        Value::Object(o) => {
            if o.get("type").and_then(|t| t.as_str()) == Some("text") {
                return o.get("text").and_then(|t| t.as_str()).unwrap_or("").to_string();
            }
            let inner: Vec<String> = o.get("content").and_then(|c| c.as_array()).map(|a| a.iter().map(adf_text).collect()).unwrap_or_default();
            let block = matches!(o.get("type").and_then(|t| t.as_str()), Some("paragraph" | "heading" | "listItem" | "codeBlock"));
            let j = inner.join("");
            if block { format!("{j}\n") } else { j }
        }
        _ => String::new(),
    }
}

pub fn jira_issue(v: &Value, base: &str) -> TIssue {
    let f = &v["fields"];
    let key = s(&v["key"]);
    TIssue {
        tracker: "jira".into(),
        url: format!("{base}/browse/{key}"),
        key,
        title: s(&f["summary"]),
        status: s(&f["status"]["name"]),
        status_type: status_type_jira(f["status"]["statusCategory"]["key"].as_str().unwrap_or("")).into(),
        assignee: s(&f["assignee"]["displayName"]),
        updated: s(&f["updated"]),
        description: adf_text(&f["description"]).trim().chars().take(2000).collect(),
    }
}

pub fn linear_issue(n: &Value) -> TIssue {
    TIssue {
        tracker: "linear".into(),
        key: s(&n["identifier"]),
        title: s(&n["title"]),
        status: s(&n["state"]["name"]),
        status_type: status_type_linear(n["state"]["type"].as_str().unwrap_or("")).into(),
        url: s(&n["url"]),
        assignee: s(&n["assignee"]["name"]),
        updated: s(&n["updatedAt"]),
        description: s(&n["description"]).trim().chars().take(2000).collect(),
    }
}

fn adf_doc(text: &str) -> Value {
    let paras: Vec<Value> = text
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| json!({"type": "paragraph", "content": [{"type": "text", "text": l}]}))
        .collect();
    json!({"type": "doc", "version": 1, "content": paras})
}

// ---------------------------------------------------------------- HTTP

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(30))).http_status_as_error(false).build().into()
}

fn http(method: &str, url: &str, query: &[(&str, &str)], auth: &str, body: Option<Value>) -> Res<Value> {
    let a = agent();
    let result = if method == "GET" {
        let mut r = a.get(url).header("Authorization", auth).header("Accept", "application/json").header("User-Agent", "Githydra");
        for (k, v) in query {
            r = r.query(*k, *v);
        }
        r.call()
    } else {
        let r = a.post(url).header("Authorization", auth).header("Accept", "application/json").header("User-Agent", "Githydra");
        match body {
            Some(b) => r.send_json(&b),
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
                v["errorMessages"][0].as_str().map(String::from).or_else(|| v["message"].as_str().map(String::from)).or_else(|| v["errors"][0]["message"].as_str().map(String::from))
            })
            .unwrap_or_else(|| text.chars().take(200).collect());
        let hint = if status == 401 || status == 403 { " (check the credentials in Integrations)" } else { "" };
        return Err(format!("{status}: {msg}{hint}"));
    }
    if text.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|e| format!("bad response: {e}"))
}

struct Conn {
    cfg: Cfg,
    base: String,
    auth: String,
}

fn auth_for(cfg: &Cfg, token: &str) -> Res<Conn> {
    match cfg.kind.as_str() {
        "jira" => {
            let host = norm_site(&cfg.site)?;
            let email = cfg.email.trim();
            if email.is_empty() || email.contains(':') {
                return Err("Enter the Atlassian account email".into());
            }
            let b64 = base64::engine::general_purpose::STANDARD.encode(format!("{email}:{token}"));
            Ok(Conn { cfg: cfg.clone(), base: format!("https://{host}"), auth: format!("Basic {b64}") })
        }
        "linear" => Ok(Conn { cfg: cfg.clone(), base: "https://api.linear.app".into(), auth: token.to_string() }),
        _ => Err("unknown tracker".into()),
    }
}

fn conn(cfg: &Cfg) -> Res<Conn> {
    let name = keyring_name(cfg)?;
    let tok = token_get(&name).ok_or("Not connected: add the credentials in Integrations > Issue trackers")?;
    auth_for(cfg, &tok)
}

impl Conn {
    fn jira(&self, method: &str, path: &str, q: &[(&str, &str)], body: Option<Value>) -> Res<Value> {
        http(method, &format!("{}{}", self.base, path), q, &self.auth, body)
    }
    fn gql(&self, query: &str, vars: Value) -> Res<Value> {
        let v = http("POST", &format!("{}/graphql", self.base), &[], &self.auth, Some(json!({"query": query, "variables": vars})))?;
        if let Some(m) = v["errors"][0]["message"].as_str() {
            return Err(m.to_string());
        }
        Ok(v["data"].clone())
    }
}

const LINEAR_FIELDS: &str = "id identifier title description url updatedAt assignee { name } state { id name type }";
const JIRA_FIELDS: &str = "summary,status,assignee,updated,description";

fn jira_search(c: &Conn, jql: &str, max: u32) -> Res<Vec<TIssue>> {
    let m = max.to_string();
    let v = c.jira("GET", "/rest/api/3/search/jql", &[("jql", jql), ("fields", JIRA_FIELDS), ("maxResults", &m)], None)?;
    Ok(v["issues"].as_array().map(|a| a.iter().map(|i| jira_issue(i, &c.base)).collect()).unwrap_or_default())
}

/// Linear filter for a key like `ENG-12`: team key + issue number (built as JSON, never concatenated).
fn linear_key_filter(key: &str) -> Res<Value> {
    let (team, num) = key.rsplit_once('-').ok_or("bad key")?;
    let n: i64 = num.parse().map_err(|_| "bad key")?;
    Ok(json!({"team": {"key": {"eqIgnoreCase": team}}, "number": {"eq": n}}))
}

fn linear_find(c: &Conn, key: &str) -> Res<Value> {
    let key = need_key(key)?;
    let q = format!("query($f: IssueFilter) {{ issues(filter: $f, first: 1) {{ nodes {{ {LINEAR_FIELDS} team {{ states {{ nodes {{ id name type position }} }} }} }} }} }}");
    let d = c.gql(&q, json!({"f": linear_key_filter(&key)?}))?;
    d["issues"]["nodes"].get(0).cloned().filter(|x| !x.is_null()).ok_or_else(|| format!("Issue {key} not found"))
}

// ---------------------------------------------------------------- commands

/// Check credentials without storing them. Returns the account display name.
fn verify(c: &Conn) -> Res<String> {
    match c.cfg.kind.as_str() {
        "jira" => {
            let v = c.jira("GET", "/rest/api/3/myself", &[], None)?;
            Ok(s(&v["displayName"]))
        }
        _ => {
            let d = c.gql("query { viewer { name email } }", json!({}))?;
            Ok(s(&d["viewer"]["name"]))
        }
    }
}

/// Test the given credentials; on success store the token in the keychain. Returns the account name.
#[tauri::command(async)]
pub fn tracker_connect(cfg: Cfg, token: String) -> Res<String> {
    let token = token.trim().to_string();
    if token.is_empty() {
        return Err("Enter the API token".into());
    }
    let c = auth_for(&cfg, &token)?;
    let name = verify(&c)?;
    token_set(keyring_name(&cfg)?, token)?;
    Ok(name)
}

/// Test the stored credentials.
#[tauri::command(async)]
pub fn tracker_test(cfg: Cfg) -> Res<String> {
    verify(&conn(&cfg)?)
}

#[tauri::command(async)]
pub fn tracker_has(cfg: Cfg) -> bool {
    keyring_name(&cfg).ok().map(|n| token_get(&n).is_some()).unwrap_or(false)
}

#[tauri::command(async)]
pub fn tracker_disconnect(cfg: Cfg) -> Res<()> {
    let _ = token_delete(keyring_name(&cfg)?);
    Ok(())
}

/// Open issues assigned to me.
#[tauri::command(async)]
pub fn tracker_my_issues(cfg: Cfg) -> Res<Vec<TIssue>> {
    let c = conn(&cfg)?;
    match cfg.kind.as_str() {
        "jira" => jira_search(&c, "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC", 50),
        _ => {
            let q = format!("query {{ viewer {{ assignedIssues(first: 50, orderBy: updatedAt, filter: {{ state: {{ type: {{ nin: [\"completed\", \"canceled\"] }} }} }}) {{ nodes {{ {LINEAR_FIELDS} }} }} }} }}");
            let d = c.gql(&q, json!({}))?;
            Ok(d["viewer"]["assignedIssues"]["nodes"].as_array().map(|a| a.iter().map(linear_issue).collect()).unwrap_or_default())
        }
    }
}

/// Search issues by text or key.
#[tauri::command(async)]
pub fn tracker_search(cfg: Cfg, query: String) -> Res<Vec<TIssue>> {
    let q = query.trim();
    if q.is_empty() {
        return tracker_my_issues(cfg);
    }
    let c = conn(&cfg)?;
    let as_key = q.to_uppercase();
    match cfg.kind.as_str() {
        "jira" => {
            let esc = jql_escape(q);
            let jql = if valid_key(&as_key) {
                format!("key = \"{as_key}\" OR text ~ \"{esc}\" ORDER BY updated DESC")
            } else {
                format!("text ~ \"{esc}\" ORDER BY updated DESC")
            };
            jira_search(&c, &jql, 30)
        }
        _ => {
            let filter = if valid_key(&as_key) { linear_key_filter(&as_key)? } else { json!({"title": {"containsIgnoreCase": q}}) };
            let gq = format!("query($f: IssueFilter) {{ issues(filter: $f, first: 30, orderBy: updatedAt) {{ nodes {{ {LINEAR_FIELDS} }} }} }}");
            let d = c.gql(&gq, json!({"f": filter}))?;
            Ok(d["issues"]["nodes"].as_array().map(|a| a.iter().map(linear_issue).collect()).unwrap_or_default())
        }
    }
}

/// One issue by key.
#[tauri::command(async)]
pub fn tracker_get(cfg: Cfg, key: String) -> Res<TIssue> {
    let c = conn(&cfg)?;
    let key = need_key(&key)?;
    match cfg.kind.as_str() {
        "jira" => {
            let v = c.jira("GET", &format!("/rest/api/3/issue/{key}"), &[("fields", JIRA_FIELDS)], None)?;
            Ok(jira_issue(&v, &c.base))
        }
        _ => Ok(linear_issue(&linear_find(&c, &key)?)),
    }
}

/// Statuses the issue can move to right now.
#[tauri::command(async)]
pub fn tracker_transitions(cfg: Cfg, key: String) -> Res<Vec<TTransition>> {
    let c = conn(&cfg)?;
    let key = need_key(&key)?;
    match cfg.kind.as_str() {
        "jira" => {
            let v = c.jira("GET", &format!("/rest/api/3/issue/{key}/transitions"), &[], None)?;
            Ok(v["transitions"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|t| TTransition {
                            id: s(&t["id"]),
                            name: Some(s(&t["to"]["name"])).filter(|x| !x.is_empty()).unwrap_or_else(|| s(&t["name"])),
                            status_type: status_type_jira(t["to"]["statusCategory"]["key"].as_str().unwrap_or("")).into(),
                        })
                        .collect()
                })
                .unwrap_or_default())
        }
        _ => {
            let n = linear_find(&c, &key)?;
            let mut states: Vec<&Value> = n["team"]["states"]["nodes"].as_array().map(|a| a.iter().collect()).unwrap_or_default();
            states.sort_by(|a, b| a["position"].as_f64().partial_cmp(&b["position"].as_f64()).unwrap_or(std::cmp::Ordering::Equal));
            Ok(states
                .into_iter()
                .map(|t| TTransition { id: s(&t["id"]), name: s(&t["name"]), status_type: status_type_linear(t["type"].as_str().unwrap_or("")).into() })
                .collect())
        }
    }
}

/// Move an issue using an id from `tracker_transitions`.
#[tauri::command(async)]
pub fn tracker_transition(cfg: Cfg, key: String, transition_id: String) -> Res<()> {
    let c = conn(&cfg)?;
    let key = need_key(&key)?;
    let tid = transition_id.trim();
    if tid.is_empty() || !tid.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-') {
        return Err("bad status id".into());
    }
    match cfg.kind.as_str() {
        "jira" => {
            c.jira("POST", &format!("/rest/api/3/issue/{key}/transitions"), &[], Some(json!({"transition": {"id": tid}})))?;
            Ok(())
        }
        _ => {
            let n = linear_find(&c, &key)?;
            let d = c.gql(
                "mutation($id: String!, $s: String!) { issueUpdate(id: $id, input: { stateId: $s }) { success } }",
                json!({"id": s(&n["id"]), "s": tid}),
            )?;
            if d["issueUpdate"]["success"].as_bool() == Some(true) { Ok(()) } else { Err("Linear refused the status change".into()) }
        }
    }
}

#[tauri::command(async)]
pub fn tracker_comment(cfg: Cfg, key: String, body: String) -> Res<()> {
    if body.trim().is_empty() {
        return Err("Write a comment first".into());
    }
    let c = conn(&cfg)?;
    let key = need_key(&key)?;
    match cfg.kind.as_str() {
        "jira" => {
            c.jira("POST", &format!("/rest/api/3/issue/{key}/comment"), &[], Some(json!({"body": adf_doc(&body)})))?;
            Ok(())
        }
        _ => {
            let n = linear_find(&c, &key)?;
            let d = c.gql(
                "mutation($id: String!, $b: String!) { commentCreate(input: { issueId: $id, body: $b }) { success } }",
                json!({"id": s(&n["id"]), "b": body}),
            )?;
            if d["commentCreate"]["success"].as_bool() == Some(true) { Ok(()) } else { Err("Linear refused the comment".into()) }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sites() {
        assert_eq!(norm_site("https://Acme.atlassian.net/").unwrap(), "acme.atlassian.net");
        assert_eq!(norm_site("acme.atlassian.net").unwrap(), "acme.atlassian.net");
        assert!(norm_site("http://acme.atlassian.net").is_err());
        assert!(norm_site("acme").is_err());
        assert!(norm_site("evil.com/x?y=z").is_err());
        assert!(norm_site("a.com@evil.com").is_err());
        assert!(norm_site("").is_err());
    }

    #[test]
    fn keys() {
        assert!(valid_key("ABC-123"));
        assert!(valid_key("A1-7"));
        assert!(!valid_key("abc-1"));
        assert!(!valid_key("A-1"));
        assert!(!valid_key("ABC-"));
        assert!(!valid_key("ABC-1x"));
        assert!(!valid_key("ABC-1\" OR 1=1"));
    }

    #[test]
    fn jql() {
        assert_eq!(jql_escape("a\"b\\c\nd"), "a\\\"b\\\\c d");
    }

    #[test]
    fn jira_mapping() {
        let v = json!({"key": "ABC-1", "fields": {"summary": "Fix it", "status": {"name": "In Progress", "statusCategory": {"key": "indeterminate"}},
            "assignee": {"displayName": "Ann"}, "updated": "2026-01-01T00:00:00.000+0000",
            "description": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Hello"}]}]}}});
        let i = jira_issue(&v, "https://acme.atlassian.net");
        assert_eq!(i.key, "ABC-1");
        assert_eq!(i.url, "https://acme.atlassian.net/browse/ABC-1");
        assert_eq!(i.status_type, "progress");
        assert_eq!(i.assignee, "Ann");
        assert_eq!(i.description, "Hello");
        let none = jira_issue(&json!({"key": "X-1", "fields": {"status": {"name": "To Do", "statusCategory": {"key": "new"}}, "description": null}}), "https://a.b");
        assert_eq!(none.status_type, "todo");
        assert_eq!(none.description, "");
    }

    #[test]
    fn linear_mapping() {
        let v = json!({"identifier": "ENG-12", "title": "T", "url": "https://linear.app/x/issue/ENG-12", "updatedAt": "2026-01-01",
            "assignee": null, "state": {"id": "s1", "name": "Done", "type": "completed"}, "description": "body"});
        let i = linear_issue(&v);
        assert_eq!((i.key.as_str(), i.status_type.as_str(), i.assignee.as_str()), ("ENG-12", "done", ""));
        assert_eq!(linear_key_filter("ENG-12").unwrap(), json!({"team": {"key": {"eqIgnoreCase": "ENG"}}, "number": {"eq": 12}}));
    }

    #[test]
    fn comment_doc() {
        let d = adf_doc("a\n\nb");
        assert_eq!(d["content"].as_array().unwrap().len(), 2);
        assert_eq!(adf_text(&d).trim(), "a\nb");
    }

    #[test]
    fn jira_auth_header() {
        let c = auth_for(&Cfg { kind: "jira".into(), site: "acme.atlassian.net".into(), email: "a@b.c".into() }, "tok").unwrap();
        assert_eq!(c.base, "https://acme.atlassian.net");
        assert!(c.auth.starts_with("Basic "));
        assert!(auth_for(&Cfg { kind: "jira".into(), site: "acme.atlassian.net".into(), email: "".into() }, "t").is_err());
    }
}
