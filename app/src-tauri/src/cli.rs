//! Thin wrapper around the system `git` binary, used for operations where matching real git behavior matters
//! (merge, rebase, push, ...). Never prompts on a terminal and never opens an editor.

use std::io::Write;
use std::process::{Command, Stdio};

pub type Res<T> = Result<T, String>;

pub fn git(path: &str, args: &[&str]) -> Res<String> {
    run(path, args.iter().map(|s| s.to_string()).collect(), None, vec![])
}

pub fn run(path: &str, args: Vec<String>, stdin: Option<String>, env: Vec<(String, String)>) -> Res<String> {
    let mut cmd = Command::new("git");
    cmd.args(&args)
        .current_dir(path)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        .env("GIT_PAGER", "cat")
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in env {
        cmd.env(k, v);
    }
    no_window(&mut cmd);
    let mut child = cmd.spawn().map_err(|x| {
        if x.kind() == std::io::ErrorKind::NotFound {
            "Git is not installed or not on PATH. Install it from https://git-scm.com and restart Githydra.".to_string()
        } else {
            x.to_string()
        }
    })?;
    if let Some(s) = stdin {
        if let Some(mut si) = child.stdin.take() {
            let _ = si.write_all(s.as_bytes());
        }
    }
    let out = child.wait_with_output().map_err(|x| x.to_string())?;
    let mut text = String::from_utf8_lossy(&out.stdout).to_string();
    let err = String::from_utf8_lossy(&out.stderr);
    if !err.trim().is_empty() {
        if !text.is_empty() && !text.ends_with('\n') {
            text.push('\n');
        }
        text.push_str(&err);
    }
    let text = text.trim_end().to_string();
    if out.status.success() {
        Ok(text)
    } else if text.is_empty() {
        Err(format!("git {} failed ({})", args.first().cloned().unwrap_or_default(), out.status))
    } else {
        Err(text)
    }
}

/// Run an arbitrary shell line (for the embedded terminal). Returns (output, exit code).
pub fn shell(path: &str, line: &str) -> Res<(String, i32)> {
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/C", line]);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", line]);
        c
    };
    cmd.current_dir(path).env("GIT_TERMINAL_PROMPT", "0").stdin(Stdio::null());
    no_window(&mut cmd);
    let out = cmd.output().map_err(|x| x.to_string())?;
    let mut text = String::from_utf8_lossy(&out.stdout).to_string();
    text.push_str(&String::from_utf8_lossy(&out.stderr));
    Ok((text, out.status.code().unwrap_or(-1)))
}

#[cfg(windows)]
fn no_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
}
#[cfg(not(windows))]
fn no_window(_: &mut Command) {}
