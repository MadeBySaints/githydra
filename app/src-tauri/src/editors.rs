//! Editors ("Open in"): detect installed editors, open a folder or a file at a line, run a user template.
//! Nothing here goes through a shell: programs are spawned with an argument vector.

use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};

type Res<T> = Result<T, String>;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Editor {
    pub id: String,
    pub name: String,
    /// Resolved executable.
    pub exe: String,
}

#[derive(Clone, Copy, PartialEq)]
enum Style {
    /// `code -r folder -g file:line`
    Vscode,
    /// `zed file:line`, `subl file:line`
    ColonLine,
    /// `notepad++ -n12 file`
    Npp,
    /// `idea folder --line 12 file`
    Jetbrains,
}

struct Def {
    id: &'static str,
    name: &'static str,
    style: Style,
    /// Names looked up on PATH.
    cmds: &'static [&'static str],
    /// Well-known absolute locations. `%LOCALAPPDATA%`, `%PROGRAMFILES%` and `~` are expanded.
    paths: &'static [&'static str],
}

const DEFS: &[Def] = &[
    Def { id: "vscode", name: "Visual Studio Code", style: Style::Vscode, cmds: &["code"], paths: &[
        "%LOCALAPPDATA%/Programs/Microsoft VS Code/bin/code.cmd", "%PROGRAMFILES%/Microsoft VS Code/bin/code.cmd",
        "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code", "/usr/share/code/bin/code", "/snap/bin/code"] },
    Def { id: "vscode-insiders", name: "VS Code Insiders", style: Style::Vscode, cmds: &["code-insiders"], paths: &[
        "%LOCALAPPDATA%/Programs/Microsoft VS Code Insiders/bin/code-insiders.cmd",
        "/Applications/Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code-insiders"] },
    Def { id: "cursor", name: "Cursor", style: Style::Vscode, cmds: &["cursor"], paths: &[
        "%LOCALAPPDATA%/Programs/cursor/resources/app/bin/cursor.cmd", "%LOCALAPPDATA%/Programs/Cursor/resources/app/bin/cursor.cmd",
        "/Applications/Cursor.app/Contents/Resources/app/bin/cursor", "/usr/bin/cursor", "~/.local/bin/cursor"] },
    Def { id: "windsurf", name: "Windsurf", style: Style::Vscode, cmds: &["windsurf"], paths: &[
        "%LOCALAPPDATA%/Programs/Windsurf/bin/windsurf.cmd", "/Applications/Windsurf.app/Contents/Resources/app/bin/windsurf",
        "~/.codeium/windsurf/bin/windsurf"] },
    Def { id: "vscodium", name: "VSCodium", style: Style::Vscode, cmds: &["codium"], paths: &[
        "%LOCALAPPDATA%/Programs/VSCodium/bin/codium.cmd", "%PROGRAMFILES%/VSCodium/bin/codium.cmd",
        "/Applications/VSCodium.app/Contents/Resources/app/bin/codium"] },
    Def { id: "zed", name: "Zed", style: Style::ColonLine, cmds: &["zed", "zeditor"], paths: &[
        "%LOCALAPPDATA%/Programs/Zed/Zed.exe", "/Applications/Zed.app/Contents/MacOS/cli", "~/.local/bin/zed"] },
    Def { id: "sublime", name: "Sublime Text", style: Style::ColonLine, cmds: &["subl"], paths: &[
        "%PROGRAMFILES%/Sublime Text/subl.exe", "%PROGRAMFILES%/Sublime Text 3/subl.exe",
        "/Applications/Sublime Text.app/Contents/SharedSupport/bin/subl", "/opt/sublime_text/sublime_text"] },
    Def { id: "notepadpp", name: "Notepad++", style: Style::Npp, cmds: &["notepad++"], paths: &[
        "%PROGRAMFILES%/Notepad++/notepad++.exe", "%PROGRAMFILES(X86)%/Notepad++/notepad++.exe"] },
    Def { id: "idea", name: "IntelliJ IDEA", style: Style::Jetbrains, cmds: &["idea", "idea64"], paths: &[
        "%LOCALAPPDATA%/JetBrains/Toolbox/scripts/idea.cmd", "~/Library/Application Support/JetBrains/Toolbox/scripts/idea",
        "~/.local/share/JetBrains/Toolbox/scripts/idea"] },
    Def { id: "webstorm", name: "WebStorm", style: Style::Jetbrains, cmds: &["webstorm"], paths: &[
        "%LOCALAPPDATA%/JetBrains/Toolbox/scripts/webstorm.cmd", "~/Library/Application Support/JetBrains/Toolbox/scripts/webstorm",
        "~/.local/share/JetBrains/Toolbox/scripts/webstorm"] },
    Def { id: "pycharm", name: "PyCharm", style: Style::Jetbrains, cmds: &["pycharm", "charm"], paths: &[
        "%LOCALAPPDATA%/JetBrains/Toolbox/scripts/pycharm.cmd", "~/Library/Application Support/JetBrains/Toolbox/scripts/pycharm",
        "~/.local/share/JetBrains/Toolbox/scripts/pycharm"] },
    Def { id: "clion", name: "CLion", style: Style::Jetbrains, cmds: &["clion"], paths: &[
        "%LOCALAPPDATA%/JetBrains/Toolbox/scripts/clion.cmd", "~/Library/Application Support/JetBrains/Toolbox/scripts/clion",
        "~/.local/share/JetBrains/Toolbox/scripts/clion"] },
    Def { id: "rustrover", name: "RustRover", style: Style::Jetbrains, cmds: &["rustrover"], paths: &[
        "%LOCALAPPDATA%/JetBrains/Toolbox/scripts/rustrover.cmd", "~/Library/Application Support/JetBrains/Toolbox/scripts/rustrover",
        "~/.local/share/JetBrains/Toolbox/scripts/rustrover"] },
    Def { id: "goland", name: "GoLand", style: Style::Jetbrains, cmds: &["goland"], paths: &[
        "%LOCALAPPDATA%/JetBrains/Toolbox/scripts/goland.cmd", "~/Library/Application Support/JetBrains/Toolbox/scripts/goland",
        "~/.local/share/JetBrains/Toolbox/scripts/goland"] },
    Def { id: "rider", name: "Rider", style: Style::Jetbrains, cmds: &["rider"], paths: &[
        "%LOCALAPPDATA%/JetBrains/Toolbox/scripts/rider.cmd", "~/Library/Application Support/JetBrains/Toolbox/scripts/rider",
        "~/.local/share/JetBrains/Toolbox/scripts/rider"] },
];

fn expand(p: &str) -> Option<PathBuf> {
    let mut s = p.to_string();
    for var in ["LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)"] {
        let tag = format!("%{var}%");
        if s.contains(&tag) {
            s = s.replace(&tag, &std::env::var(var).ok()?);
        }
    }
    if let Some(rest) = s.strip_prefix("~/") {
        let home = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).ok()?;
        s = format!("{home}/{rest}");
    }
    Some(PathBuf::from(s))
}

fn on_path(cmd: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    let exts: Vec<&str> = if cfg!(windows) { vec![".exe", ".cmd", ".bat"] } else { vec![""] };
    for dir in std::env::split_paths(&path) {
        for ext in &exts {
            let f = dir.join(format!("{cmd}{ext}"));
            if f.is_file() {
                return Some(f);
            }
        }
    }
    None
}

fn find(def: &Def) -> Option<PathBuf> {
    def.cmds
        .iter()
        .find_map(|c| on_path(c))
        .or_else(|| def.paths.iter().filter_map(|p| expand(p)).find(|p| p.is_file()))
}

#[tauri::command(async)]
pub fn editors_detect() -> Vec<Editor> {
    DEFS.iter()
        .filter_map(|d| find(d).map(|exe| Editor { id: d.id.into(), name: d.name.into(), exe: exe.to_string_lossy().to_string() }))
        .collect()
}

/// Split a command template into arguments. Understands "double" and 'single' quotes and backslash-escaped quotes
/// inside double quotes. Placeholders are substituted afterwards, per argument, so values never get re-split.
pub fn split_args(s: &str) -> Res<Vec<String>> {
    let mut out = vec![];
    let mut cur = String::new();
    let mut has = false;
    let mut q: Option<char> = None;
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        match q {
            Some(qc) if c == qc => q = None,
            Some('"') if c == '\\' && matches!(it.peek(), Some('"')) => {
                cur.push('"');
                it.next();
            }
            Some(_) => cur.push(c),
            None if c == '"' || c == '\'' => {
                q = Some(c);
                has = true;
            }
            None if c.is_whitespace() => {
                if has || !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                    has = false;
                }
            }
            None => cur.push(c),
        }
    }
    if q.is_some() {
        return Err("Unclosed quote in command".into());
    }
    if has || !cur.is_empty() {
        out.push(cur);
    }
    Ok(out)
}

/// Build (program, args) from a template. `{path}` = repo folder, `{file}` = absolute file (or the folder when none), `{line}` = line (default 1).
pub fn expand_template(tpl: &str, path: &str, file: &str, line: u32) -> Res<(String, Vec<String>)> {
    let parts = split_args(tpl)?;
    let sub = |a: &str| a.replace("{path}", path).replace("{file}", file).replace("{line}", &line.to_string());
    let mut it = parts.iter();
    let prog = it.next().ok_or("The custom command is empty")?;
    if prog.contains("{path}") || prog.contains("{file}") || prog.contains("{line}") {
        return Err("The program name cannot contain placeholders".into());
    }
    Ok((prog.clone(), it.map(|a| sub(a)).collect()))
}

fn resolve_file(path: &str, file: &str) -> Res<PathBuf> {
    let rel = Path::new(file);
    if rel.is_absolute() || rel.components().any(|c| matches!(c, Component::ParentDir | Component::Prefix(_) | Component::RootDir)) {
        return Err(format!("Invalid file path: {file}"));
    }
    Ok(Path::new(path).join(rel))
}

fn spawn(prog: &str, args: &[String], cwd: &str) -> Res<()> {
    let mut cmd = Command::new(prog);
    cmd.args(args).current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd.spawn().map(|_| ()).map_err(|x| format!("Could not start {prog}: {x}"))
}

fn builtin_args(style: Style, folder: &str, file: Option<(&str, u32)>) -> Vec<String> {
    match (style, file) {
        (Style::Vscode, None) => vec!["-r".into(), folder.into()],
        (Style::Vscode, Some((f, l))) => vec!["-r".into(), folder.into(), "-g".into(), format!("{f}:{l}")],
        (_, None) => vec![folder.into()],
        (Style::ColonLine, Some((f, l))) => vec![format!("{f}:{l}")],
        (Style::Npp, Some((f, l))) => vec![format!("-n{l}"), f.into()],
        (Style::Jetbrains, Some((f, l))) => vec![folder.into(), "--line".into(), l.to_string(), f.into()],
    }
}

fn system_open(target: &str, cwd: &str) -> Res<()> {
    let prog = if cfg!(windows) {
        "explorer.exe"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    spawn(prog, &[target.into()], cwd)
}

/// Open the repo folder (no `file`) or a file at a line in the chosen editor.
/// `editor` is a detected id, `system` (OS default) or `custom` (uses the `custom` template).
#[tauri::command(async)]
pub fn editor_open(path: String, editor: String, file: Option<String>, line: Option<u32>, custom: Option<String>) -> Res<()> {
    if !Path::new(&path).is_dir() {
        return Err(format!("Not a folder: {path}"));
    }
    let line = line.unwrap_or(1).max(1);
    let abs = match &file {
        Some(f) => Some(resolve_file(&path, f)?.to_string_lossy().to_string()),
        None => None,
    };
    match editor.as_str() {
        "custom" => {
            let tpl = custom.unwrap_or_default();
            let (prog, args) = expand_template(&tpl, &path, abs.as_deref().unwrap_or(&path), line)?;
            spawn(&prog, &args, &path)
        }
        "system" => system_open(abs.as_deref().unwrap_or(&path), &path),
        id => {
            let def = DEFS.iter().find(|d| d.id == id).ok_or_else(|| format!("Unknown editor: {id}"))?;
            let exe = find(def).ok_or_else(|| format!("{} was not found on this computer", def.name))?;
            let args = builtin_args(def.style, &path, abs.as_deref().map(|f| (f, line)));
            spawn(&exe.to_string_lossy(), &args, &path)
        }
    }
}

/// Run a custom template against the repo folder and report what was started.
#[tauri::command(async)]
pub fn editor_test(path: String, custom: String) -> Res<String> {
    if !Path::new(&path).is_dir() {
        return Err(format!("Not a folder: {path}"));
    }
    let (prog, args) = expand_template(&custom, &path, &path, 1)?;
    spawn(&prog, &args, &path)?;
    Ok(format!("Started: {prog} {}", args.iter().map(|a| format!("\"{a}\"")).collect::<Vec<_>>().join(" ")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_quotes_without_shell() {
        assert_eq!(split_args(r#"code -g "{file}:{line}" '{path}'"#).unwrap(), ["code", "-g", "{file}:{line}", "{path}"]);
        assert_eq!(split_args("a   b").unwrap(), ["a", "b"]);
        assert_eq!(split_args(r#"x "" y"#).unwrap(), ["x", "", "y"]);
        assert!(split_args("x \"oops").is_err());
    }

    #[test]
    fn placeholders_stay_single_args() {
        let (p, a) = expand_template(r#"myed --goto "{file}:{line}" {path}"#, "C:/my repo; rm -rf", "C:/my repo; rm -rf/a b.rs", 7).unwrap();
        assert_eq!(p, "myed");
        assert_eq!(a, ["--goto", "C:/my repo; rm -rf/a b.rs:7", "C:/my repo; rm -rf"]);
        assert!(expand_template("{path}", "x", "x", 1).is_err());
        assert!(expand_template("  ", "x", "x", 1).is_err());
    }

    #[test]
    fn file_must_stay_inside_repo() {
        assert!(resolve_file("/r", "../etc/passwd").is_err());
        assert!(resolve_file("/r", "/etc/passwd").is_err());
        assert!(resolve_file("/r", "src/a.rs").is_ok());
    }

    #[test]
    fn builtin_arg_shapes() {
        assert_eq!(builtin_args(Style::Vscode, "/r", Some(("/r/a", 3))), ["-r", "/r", "-g", "/r/a:3"]);
        assert_eq!(builtin_args(Style::Jetbrains, "/r", Some(("/r/a", 3))), ["/r", "--line", "3", "/r/a"]);
        assert_eq!(builtin_args(Style::Npp, "/r", Some(("/r/a", 3))), ["-n3", "/r/a"]);
    }
}
