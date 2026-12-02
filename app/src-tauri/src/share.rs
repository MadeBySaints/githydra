//! Share uncommitted work as a patch (file or clipboard), without any hosted service.

use crate::cli::{git, run, Res};

/// A binary-safe patch of everything uncommitted, including new files. A throwaway index is used,
/// so the real index and working tree are not touched.
fn build(path: &str) -> Res<String> {
    git(path, &["rev-parse", "--verify", "-q", "HEAD"]).map_err(|_| "Make a first commit before sharing changes".to_string())?;
    let tag = format!("{}-{:?}", std::process::id(), std::thread::current().id()).replace(|c: char| !c.is_ascii_alphanumeric() && c != '-', "");
    let index = std::env::temp_dir().join(format!("githydra-share-{tag}.index"));
    let patch = index.with_extension("patch");
    let env = || vec![("GIT_INDEX_FILE".to_string(), index.to_string_lossy().to_string())];
    let call = |args: &[&str]| run(path, args.iter().map(|s| s.to_string()).collect(), None, env());
    let out = format!("--output={}", patch.to_string_lossy());
    let result = call(&["read-tree", "HEAD"])
        .and_then(|_| call(&["add", "-A"]))
        // --output keeps the bytes exact; captured output would be trimmed
        .and_then(|_| call(&["diff", "--cached", "--binary", "--no-ext-diff", "--no-color", &out, "HEAD"]))
        .and_then(|_| std::fs::read_to_string(&patch).map_err(|_| "The changes are not valid UTF-8 text".to_string()));
    let _ = std::fs::remove_file(&index);
    let _ = std::fs::remove_file(&patch);
    let text = result?;
    if text.is_empty() {
        return Err("There are no uncommitted changes".into());
    }
    Ok(text)
}

#[tauri::command(async)]
pub fn share_create(path: String) -> Res<String> {
    build(&path)
}

#[tauri::command(async)]
pub fn share_save(path: String, dest: String) -> Res<()> {
    std::fs::write(dest, build(&path)?).map_err(|x| x.to_string())
}

/// Apply a shared patch to the working tree. Falls back to a three-way apply, which may leave conflicts.
#[tauri::command(async)]
pub fn share_apply(path: String, text: String, check_only: bool) -> Res<String> {
    if text.trim().is_empty() {
        return Err("Paste a patch first".into());
    }
    // Only undo a clipboard that converted every line ending; CRLF inside file content must survive.
    let converted = text.split('\n').next().is_some_and(|l| l.ends_with('\r'));
    let mut text = if converted { text.replace("\r\n", "\n") } else { text };
    if !text.ends_with('\n') {
        text.push('\n');
    }
    // A binary section ends with a blank line; without it git silently skips that file.
    let ends_binary = text.rsplit("\ndiff --git ").next().is_some_and(|s| s.contains("GIT binary patch"));
    if ends_binary && !text.ends_with("\n\n") {
        text.push('\n');
    }
    let apply = |extra: &str| run(&path, ["apply", "--whitespace=nowarn", extra, "-"].iter().filter(|a| !a.is_empty()).map(|a| a.to_string()).collect(), Some(text.clone()), vec![]);
    let clean = apply("--check");
    if check_only {
        return clean.map(|_| "The patch applies cleanly".to_string());
    }
    match clean {
        Ok(_) => apply("").map(|_| "Patch applied to the working tree".to_string()),
        Err(_) => apply("--3way").map(|_| "Patch applied with a three-way merge".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::tests::{commit_file, init};

    #[test]
    fn round_trip_leaves_the_index_alone() {
        let (p, dir) = init("share");
        commit_file(&p, &dir, "a.txt", "one\n", "start");
        assert!(share_create(p.clone()).is_err(), "nothing to share");
        std::fs::write(dir.join("a.txt"), "one\ntwo\n").unwrap();
        std::fs::write(dir.join("new.bin"), [0u8, 1, 2, 255]).unwrap();
        let patch = share_create(p.clone()).unwrap();
        assert_eq!(git(&p, &["status", "--porcelain"]).unwrap(), " M a.txt\n?? new.bin".trim_start_matches('\n'));
        git(&p, &["checkout", "-q", "--", "a.txt"]).unwrap();
        std::fs::remove_file(dir.join("new.bin")).unwrap();
        // pasted text often loses the final newline
        share_apply(p.clone(), patch.trim_end_matches('\n').to_string(), false).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "one\ntwo\n");
        assert_eq!(std::fs::read(dir.join("new.bin")).unwrap(), [0u8, 1, 2, 255]);
        assert!(share_apply(p, "garbage".into(), true).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
