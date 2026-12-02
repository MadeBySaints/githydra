//! MCP (Model Context Protocol) server over stdio, started by `githydra mcp`.
//! JSON-RPC 2.0, one message per line. stdout carries ONLY protocol messages; logs go to stderr.
//! Deliberately has no force push, hard reset, branch delete or discard tool.

use serde_json::{Value, json};
use std::io::{BufRead, Write};

type Res<T> = Result<T, String>;

const LATEST: &str = "2025-06-18";
const SUPPORTED: &[&str] = &["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_TEXT: usize = 200_000;

/// (name, description, read_only, properties, required)
fn tool_table() -> Vec<(&'static str, &'static str, bool, Value, Vec<&'static str>)> {
    let path = json!({"type":"string","description":"Absolute path of the git repository"});
    let files = json!({"type":"array","items":{"type":"string"},"description":"Paths relative to the repository root"});
    vec![
        ("git_status", "Working tree status: staged and unstaged changes per file, plus current branch.", true,
            json!({"path":path}), vec!["path"]),
        ("git_log", "Commit history of the repository (newest first).", true,
            json!({"path":path,"limit":{"type":"integer","description":"Max commits (default 30, max 500)"},"skip":{"type":"integer","description":"Commits to skip"},"only_current_branch":{"type":"boolean"}}), vec!["path"]),
        ("git_diff", "Diff of the working tree (or the staging area with staged=true), optionally for one file.", true,
            json!({"path":path,"staged":{"type":"boolean"},"file":{"type":"string","description":"Limit to this file"}}), vec!["path"]),
        ("git_show_commit", "Message, author and changed files of a commit; pass `file` for that file's patch.", true,
            json!({"path":path,"sha":{"type":"string","description":"Commit id or ref"},"file":{"type":"string"}}), vec!["path","sha"]),
        ("git_branches", "Local branches (upstream, ahead/behind), remote branches, tags and stashes.", true,
            json!({"path":path}), vec!["path"]),
        ("git_blame", "Per-line authorship of a file.", true,
            json!({"path":path,"file":{"type":"string"}}), vec!["path","file"]),
        ("git_stash_list", "List stashes.", true, json!({"path":path}), vec!["path"]),
        ("git_create_branch", "Create a branch (optionally from a start point) and optionally check it out.", false,
            json!({"path":path,"name":{"type":"string"},"from":{"type":"string","description":"Start point, default HEAD"},"checkout":{"type":"boolean"}}), vec!["path","name"]),
        ("git_checkout", "Switch to a branch, tag or commit.", false,
            json!({"path":path,"target":{"type":"string"}}), vec!["path","target"]),
        ("git_stage", "Stage files.", false, json!({"path":path,"files":files}), vec!["path","files"]),
        ("git_unstage", "Unstage files (keeps working tree changes).", false, json!({"path":path,"files":files}), vec!["path","files"]),
        ("git_commit", "Commit the staged changes. A message is required.", false,
            json!({"path":path,"message":{"type":"string"}}), vec!["path","message"]),
        ("git_fetch", "Fetch (with prune) from a remote, default origin.", false,
            json!({"path":path,"remote":{"type":"string"}}), vec!["path"]),
        ("git_pull", "Pull the current branch from origin (merge by default, rebase=true to rebase).", false,
            json!({"path":path,"rebase":{"type":"boolean"}}), vec!["path"]),
    ]
}

pub fn tools_list() -> Value {
    Value::Array(
        tool_table()
            .into_iter()
            .map(|(name, desc, ro, props, req)| {
                json!({
                    "name": name,
                    "title": name.trim_start_matches("git_").replace('_', " "),
                    "description": desc,
                    "inputSchema": {"type":"object","properties":props,"required":req},
                    "annotations": {"readOnlyHint": ro, "destructiveHint": false, "idempotentHint": ro, "openWorldHint": matches!(name, "git_fetch" | "git_pull")}
                })
            })
            .collect(),
    )
}

// ---------- argument helpers ----------

fn s(a: &Value, k: &str) -> Res<String> {
    a.get(k).and_then(Value::as_str).map(String::from).ok_or_else(|| format!("Missing required argument: {k}"))
}
fn opt_s(a: &Value, k: &str) -> Option<String> {
    a.get(k).and_then(Value::as_str).filter(|v| !v.is_empty()).map(String::from)
}
fn b(a: &Value, k: &str) -> bool {
    a.get(k).and_then(Value::as_bool).unwrap_or(false)
}
fn n(a: &Value, k: &str, d: usize, max: usize) -> usize {
    a.get(k).and_then(Value::as_u64).map(|v| v as usize).unwrap_or(d).min(max)
}

fn repo_path(a: &Value) -> Res<String> {
    let p = s(a, "path")?;
    if !std::path::Path::new(&p).is_absolute() {
        return Err("`path` must be an absolute path of a git repository".into());
    }
    crate::open(&p)?; // proves it is a repository
    Ok(p)
}

/// Refs, shas and remote names: no option injection, no spaces or control characters.
fn valid_name(v: &str, what: &str) -> Res<()> {
    if v.is_empty() || v.starts_with('-') || v.contains("..") || v.chars().any(|c| c.is_whitespace() || c.is_control() || "~^:?*[\\".contains(c)) {
        return Err(format!("Invalid {what}: {v}"));
    }
    Ok(())
}

/// Repo-relative path: not absolute, no `..`, no option-looking start.
fn valid_rel(v: &str) -> Res<()> {
    let p = std::path::Path::new(v);
    if v.is_empty()
        || v.starts_with('-')
        || p.is_absolute()
        || p.components().any(|c| matches!(c, std::path::Component::ParentDir | std::path::Component::Prefix(_) | std::path::Component::RootDir))
    {
        return Err(format!("Invalid file path (must be relative to the repository): {v}"));
    }
    Ok(())
}

fn files_arg(a: &Value) -> Res<Vec<String>> {
    let arr = a.get("files").and_then(Value::as_array).ok_or("Missing required argument: files")?;
    if arr.is_empty() {
        return Err("`files` is empty".into());
    }
    let mut out = vec![];
    for f in arr {
        let f = f.as_str().ok_or("`files` must be strings")?;
        valid_rel(f)?;
        out.push(f.to_string());
    }
    Ok(out)
}

fn pretty<T: serde::Serialize>(v: &T) -> Res<String> {
    serde_json::to_string_pretty(v).map_err(|x| x.to_string())
}

fn clip(mut t: String) -> String {
    if t.len() > MAX_TEXT {
        let mut cut = MAX_TEXT;
        while !t.is_char_boundary(cut) {
            cut -= 1;
        }
        t.truncate(cut);
        t.push_str("\n... [truncated by Githydra MCP]");
    }
    t
}

fn ok_or_empty(t: String, empty: &str) -> String {
    if t.trim().is_empty() { empty.to_string() } else { t }
}

// ---------- tools ----------

pub fn call_tool(name: &str, a: &Value) -> Res<String> {
    let p = repo_path(a)?;
    let out = match name {
        "git_status" => {
            let info = crate::open_repo(p.clone())?;
            let changes = crate::status(p)?;
            pretty(&json!({"branch": info.head, "detached": info.detached, "state": info.state, "changes": changes}))?
        }
        "git_log" => {
            let rows = crate::viewx::commit_log_page(p, n(a, "skip", 0, 1_000_000), n(a, "limit", 30, 500), vec![], b(a, "only_current_branch"), None)?;
            let slim: Vec<Value> = rows
                .iter()
                .map(|r| json!({"id": r.id, "short": r.short, "summary": r.summary, "author": r.author, "time": r.time, "refs": r.refs.iter().map(|x| &x.name).collect::<Vec<_>>()}))
                .collect();
            pretty(&slim)?
        }
        "git_diff" => {
            let mut args = vec!["diff", "--no-color", "--no-ext-diff"];
            if b(a, "staged") {
                args.push("--cached");
            }
            args.push("--");
            let f = opt_s(a, "file");
            if let Some(f) = &f {
                valid_rel(f)?;
                args.push(f);
            }
            ok_or_empty(crate::cli::git(&p, &args)?, "No changes.")
        }
        "git_show_commit" => {
            let sha = s(a, "sha")?;
            valid_name(&sha, "commit")?;
            match opt_s(a, "file") {
                Some(f) => {
                    valid_rel(&f)?;
                    crate::ops::commit_file_diff(p, sha, f)?
                }
                None => pretty(&crate::ops::commit_detail(p, sha)?)?,
            }
        }
        "git_branches" => {
            let i = crate::open_repo(p)?;
            pretty(&json!({"head": i.head, "detached": i.detached, "local": i.local, "remote": i.remotes, "tags": i.tags, "stashes": i.stashes}))?
        }
        "git_blame" => {
            let f = s(a, "file")?;
            valid_rel(&f)?;
            pretty(&crate::ops::blame(p, f)?)?
        }
        "git_stash_list" => ok_or_empty(crate::cli::git(&p, &["stash", "list"])?, "No stashes."),
        "git_create_branch" => {
            let from = opt_s(a, "from");
            if let Some(f) = &from {
                valid_name(f, "start point")?;
            }
            crate::ops::create_branch(p, s(a, "name")?, from, b(a, "checkout"))?
        }
        "git_checkout" => crate::ops::checkout(p, s(a, "target")?)?,
        "git_stage" => {
            crate::stage(p, files_arg(a)?)?;
            "Staged.".into()
        }
        "git_unstage" => {
            crate::unstage(p, files_arg(a)?)?;
            "Unstaged.".into()
        }
        "git_commit" => {
            let msg = s(a, "message")?;
            if msg.trim().is_empty() {
                return Err("A non-empty commit message is required".into());
            }
            format!("Committed {}", crate::commit(p, msg)?)
        }
        "git_fetch" => {
            let r = opt_s(a, "remote");
            if let Some(r) = &r {
                valid_name(r, "remote")?;
            }
            ok_or_empty(crate::ops::fetch(p, r)?, "Fetched.")
        }
        "git_pull" => ok_or_empty(crate::ops::pull(p, b(a, "rebase"))?, "Pulled."),
        _ => return Err(format!("Unknown tool: {name}")),
    };
    Ok(clip(out))
}

// ---------- JSON-RPC ----------

fn err(id: &Value, code: i64, msg: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":msg}})
}

/// Handle one decoded message. Returns the response, or None for notifications.
pub fn handle(msg: &Value) -> Option<Value> {
    let method = msg.get("method").and_then(Value::as_str);
    let id = msg.get("id");
    let (Some(method), Some(id)) = (method, id) else {
        // Notification, or a response to something we never asked: nothing to answer.
        if method.is_none() && id.is_some() {
            return None;
        }
        if method.is_none() {
            return Some(err(&Value::Null, -32600, "Invalid request"));
        }
        return None;
    };
    let params = msg.get("params").cloned().unwrap_or(Value::Null);
    Some(match method {
        "initialize" => {
            let want = params.get("protocolVersion").and_then(Value::as_str).unwrap_or(LATEST);
            let ver = if SUPPORTED.contains(&want) { want } else { LATEST };
            json!({"jsonrpc":"2.0","id":id,"result":{
                "protocolVersion": ver,
                "capabilities": {"tools": {"listChanged": false}},
                "serverInfo": {"name":"githydra","title":"Githydra","version":env!("CARGO_PKG_VERSION")},
                "instructions": "Git tools backed by Githydra's engine. Every tool needs the absolute repository `path`. There are no destructive tools (no force push, hard reset, branch delete or discard)."
            }})
        }
        "ping" => json!({"jsonrpc":"2.0","id":id,"result":{}}),
        "tools/list" => json!({"jsonrpc":"2.0","id":id,"result":{"tools":tools_list()}}),
        "tools/call" => {
            let Some(name) = params.get("name").and_then(Value::as_str) else {
                return Some(err(id, -32602, "Missing tool name"));
            };
            if !tool_table().iter().any(|t| t.0 == name) {
                return Some(err(id, -32602, &format!("Unknown tool: {name}")));
            }
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let (text, is_err) = match call_tool(name, &args) {
                Ok(t) => (t, false),
                Err(e) => (e, true),
            };
            json!({"jsonrpc":"2.0","id":id,"result":{"content":[{"type":"text","text":text}],"isError":is_err}})
        }
        _ => err(id, -32601, &format!("Method not found: {method}")),
    })
}

/// Handle one raw line (JSON or batch). Returns the line to write, if any.
pub fn handle_line(line: &str) -> Option<String> {
    let v: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(x) => return Some(err(&Value::Null, -32700, &format!("Parse error: {x}")).to_string()),
    };
    match v {
        Value::Array(items) => {
            let out: Vec<Value> = items.iter().filter_map(handle).collect();
            if out.is_empty() { None } else { Some(Value::Array(out).to_string()) }
        }
        other => handle(&other).map(|r| r.to_string()),
    }
}

/// Blocking stdio loop. Returns when stdin closes.
pub fn serve() {
    eprintln!("githydra mcp: ready (protocol {LATEST})");
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        if let Some(resp) = handle_line(&line) {
            if writeln!(out, "{resp}").and_then(|_| out.flush()).is_err() {
                break;
            }
        }
    }
    eprintln!("githydra mcp: stdin closed, exiting");
}

/// Entry for `githydra mcp`: true when this process was started as the MCP server (and has finished serving).
pub fn run_if_requested() -> bool {
    if std::env::args().nth(1).as_deref() == Some("mcp") {
        serve();
        true
    } else {
        false
    }
}

// ---------- Tauri commands ----------

#[tauri::command]
pub fn mcp_exe_path() -> Res<String> {
    std::env::current_exe().map(|p| p.to_string_lossy().to_string()).map_err(|x| x.to_string())
}

#[derive(serde::Serialize)]
pub struct McpTool {
    name: String,
    description: String,
    read_only: bool,
}

#[tauri::command]
pub fn mcp_tools() -> Vec<McpTool> {
    tool_table().into_iter().map(|t| McpTool { name: t.0.into(), description: t.1.into(), read_only: t.2 }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rpc(v: Value) -> Value {
        serde_json::from_str(&handle_line(&v.to_string()).expect("response")).unwrap()
    }
    fn call(path: &str, name: &str, args: Value) -> Value {
        let mut a = args;
        a["path"] = json!(path);
        rpc(json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":name,"arguments":a}}))
    }
    fn text(r: &Value) -> String {
        r["result"]["content"][0]["text"].as_str().unwrap().to_string()
    }

    #[test]
    fn protocol_and_tools_against_temp_repo() {
        let r = rpc(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}));
        assert_eq!(r["result"]["protocolVersion"], "2025-06-18");
        assert_eq!(r["result"]["serverInfo"]["name"], "githydra");
        let r = rpc(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"1999-01-01"}}));
        assert_eq!(r["result"]["protocolVersion"], "2025-06-18", "unknown versions fall back to ours");
        assert!(handle_line(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).is_none());
        assert_eq!(rpc(json!({"jsonrpc":"2.0","id":2,"method":"ping"}))["result"], json!({}));
        assert_eq!(rpc(json!({"jsonrpc":"2.0","id":3,"method":"nope"}))["error"]["code"], -32601);
        assert_eq!(serde_json::from_str::<Value>(&handle_line("{bad").unwrap()).unwrap()["error"]["code"], -32700);

        let r = rpc(json!({"jsonrpc":"2.0","id":4,"method":"tools/list"}));
        let tools = r["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 14);
        let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
        for banned in ["push", "reset", "delete", "discard", "force"] {
            assert!(!names.iter().any(|n| n.contains(banned)), "{banned} must not be exposed");
        }
        let status = tools.iter().find(|t| t["name"] == "git_status").unwrap();
        assert_eq!(status["annotations"]["readOnlyHint"], true);
        assert_eq!(tools.iter().find(|t| t["name"] == "git_commit").unwrap()["annotations"]["readOnlyHint"], false);

        // real repo
        let dir = std::env::temp_dir().join(format!("githydra-mcp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let repo = git2::Repository::init(&dir).unwrap();
        repo.config().unwrap().set_str("user.name", "T").unwrap();
        repo.config().unwrap().set_str("user.email", "t@t").unwrap();
        let p = dir.to_string_lossy().to_string();
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();

        assert!(text(&call(&p, "git_status", json!({}))).contains("a.txt"));
        assert_eq!(call(&p, "git_stage", json!({"files":["a.txt"]}))["result"]["isError"], false);
        let bad = call(&p, "git_stage", json!({"files":["../x"]}));
        assert_eq!(bad["result"]["isError"], true);
        assert!(text(&call(&p, "git_diff", json!({"staged":true}))).contains("+one"));
        let e = call(&p, "git_commit", json!({"message":"  "}));
        assert_eq!(e["result"]["isError"], true);
        let c = call(&p, "git_commit", json!({"message":"first"}));
        assert_eq!(c["result"]["isError"], false, "{c}");
        assert!(text(&call(&p, "git_log", json!({}))).contains("first"));
        let sha = crate::cli::git(&p, &["rev-parse", "HEAD"]).unwrap();
        assert!(text(&call(&p, "git_show_commit", json!({"sha":sha}))).contains("a.txt"));
        assert_eq!(call(&p, "git_show_commit", json!({"sha":"--output=x"}))["result"]["isError"], true);
        assert!(text(&call(&p, "git_blame", json!({"file":"a.txt"}))).contains("one"));
        assert_eq!(call(&p, "git_create_branch", json!({"name":"feat","checkout":true}))["result"]["isError"], false);
        assert_eq!(call(&p, "git_create_branch", json!({"name":"-x"}))["result"]["isError"], true);
        assert!(text(&call(&p, "git_branches", json!({}))).contains("feat"));
        assert_eq!(call(&p, "git_checkout", json!({"target":"-f"}))["result"]["isError"], true);
        assert_eq!(text(&call(&p, "git_stash_list", json!({}))), "No stashes.");
        assert_eq!(call(&p, "git_unstage", json!({"files":["a.txt"]}))["result"]["isError"], false);
        // relative path and non-repo are clear errors, unknown tool is a protocol error
        assert!(text(&call("relative/dir", "git_status", json!({}))).contains("absolute"));
        assert_eq!(rpc(json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"git_push","arguments":{}}}))["error"]["code"], -32602);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
