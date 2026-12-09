//! Commit log with lane assignment for drawing the graph.
//!
//! Walk commits newest-first (topological). `lanes[i]` holds the commit id that lane i is waiting for.
//! A commit takes the first lane waiting for it (else a free one); every other lane waiting for it merges in.
//! Its first parent continues in the same lane, other parents get a lane (existing or new).

use git2::{Oid, Repository, Sort};
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Serialize, Clone, Debug)]
pub struct RefLabel {
    pub name: String,
    pub kind: &'static str, // branch | remote | tag
    pub head: bool,
}

#[derive(Serialize, Debug)]
pub struct CommitRow {
    pub id: String,
    pub short: String,
    pub summary: String,
    /// first line of the description, for the graph preview
    pub body: String,
    pub author: String,
    pub time: i64,
    pub refs: Vec<RefLabel>,
    pub lane: usize,
    /// lanes passing straight through this row (not this commit)
    pub pass: Vec<usize>,
    /// other lanes that end at this commit (merge from above)
    pub merge_in: Vec<usize>,
    /// true when a line arrives from above into this commit's lane
    pub from_above: bool,
    /// lanes (row below) that this commit's parents continue in
    pub to_parents: Vec<usize>,
    /// full hashes of the parents, oldest first. The lanes above are what those parents ended up
    /// in; the People view and the map need the edges themselves, not the layout of them.
    pub parents: Vec<String>,
}

pub fn log(repo: &Repository, limit: usize) -> Result<Vec<CommitRow>, String> {
    log_page(repo, 0, limit, &HashSet::new(), false, None)
}

/// Ref key used for visibility filtering: `branch:main`, `remote:origin/main`, `tag:v1`.
pub fn ref_key(kind: &str, name: &str) -> String {
    format!("{kind}:{name}")
}

/// Paged log. Rows `skip..skip+limit` are returned (lane state is still computed from the top so pages line up).
/// `hidden` holds ref keys to leave out; `only_current` walks from HEAD only.
/// `pinned` is a ref key whose first-parent line is kept in the leftmost lane.
pub fn log_page(repo: &Repository, skip: usize, limit: usize, hidden: &HashSet<String>, only_current: bool, pinned: Option<&str>) -> Result<Vec<CommitRow>, String> {
    let e = |x: git2::Error| x.to_string();
    let mut refs: HashMap<Oid, Vec<RefLabel>> = HashMap::new();
    let head_name = repo.head().ok().and_then(|h| h.name().map(String::from));
    for r in repo.references().map_err(e)?.flatten() {
        let Some(full) = r.name().map(String::from) else { continue };
        let kind = if full.starts_with("refs/heads/") {
            "branch"
        } else if full.starts_with("refs/remotes/") {
            "remote"
        } else if full.starts_with("refs/tags/") {
            "tag"
        } else {
            continue;
        };
        if full.ends_with("/HEAD") {
            continue;
        }
        let short = r.shorthand().unwrap_or(&full).to_string();
        let is_head = head_name.as_deref() == Some(full.as_str());
        if hidden.contains(&ref_key(kind, &short)) && !is_head {
            continue;
        }
        if only_current && !is_head {
            continue;
        }
        if let Ok(c) = r.peel_to_commit() {
            refs.entry(c.id()).or_default().push(RefLabel {
                name: r.shorthand().unwrap_or(&full).to_string(),
                kind,
                head: head_name.as_deref() == Some(full.as_str()),
            });
        }
    }

    let mut walk = repo.revwalk().map_err(e)?;
    walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME).map_err(e)?;
    if only_current {
        let _ = walk.push_head();
    } else if hidden.is_empty() {
        for glob in ["refs/heads/*", "refs/remotes/*", "refs/tags/*"] {
            let _ = walk.push_glob(glob);
        }
    } else {
        for r in repo.references().map_err(e)?.flatten() {
            let Some(full) = r.name().map(String::from) else { continue };
            let kind = if full.starts_with("refs/heads/") { "branch" } else if full.starts_with("refs/remotes/") { "remote" } else if full.starts_with("refs/tags/") { "tag" } else { continue };
            if full.ends_with("/HEAD") || hidden.contains(&ref_key(kind, r.shorthand().unwrap_or(&full))) {
                continue;
            }
            let _ = walk.push_ref(&full);
        }
    }
    if only_current || repo.head_detached().unwrap_or(false) {
        let _ = walk.push_head();
    }

    let mut lanes: Vec<Option<Oid>> = vec![];
    // The pinned tip holds lane 0 from the start. Nothing is drawn there until a line really leads to it.
    let pin = pinned.filter(|k| !only_current && !hidden.contains(*k)).and_then(|k| {
        let (kind, name) = k.split_once(':')?;
        let prefix = match kind { "branch" => "refs/heads/", "remote" => "refs/remotes/", "tag" => "refs/tags/", _ => return None };
        repo.find_reference(&format!("{prefix}{name}")).ok()?.peel_to_commit().ok().map(|c| c.id())
    });
    lanes.extend(pin.map(Some));
    let mut reserved = pin.is_some();
    let mut rows = Vec::new();
    for (idx, oid) in walk.take(skip.saturating_add(limit)).enumerate() {
        let oid = oid.map_err(e)?;
        let c = repo.find_commit(oid).map_err(e)?;

        let waiting: Vec<usize> = lanes.iter().enumerate().filter(|(_, l)| **l == Some(oid)).map(|(i, _)| i).collect();
        let at_pin = reserved && pin == Some(oid);
        let from_above = !waiting.is_empty() && !at_pin;
        let lane = match waiting.first() {
            Some(&i) => i,
            None => free_lane(&mut lanes),
        };
        let merge_in: Vec<usize> = waiting.iter().copied().filter(|&i| i != lane).collect();
        let pass: Vec<usize> = lanes
            .iter()
            .enumerate()
            .filter(|(i, l)| l.is_some() && *i != lane && !merge_in.contains(i) && !(reserved && *i == 0))
            .map(|(i, _)| i)
            .collect();
        if at_pin {
            reserved = false;
        }
        for &i in &waiting {
            lanes[i] = None;
        }

        let mut to_parents = vec![];
        for (n, p) in c.parent_ids().enumerate() {
            if n == 0 {
                lanes[lane] = Some(p);
                to_parents.push(lane);
            } else if let Some(i) = lanes.iter().position(|l| *l == Some(p)) {
                if i == 0 {
                    reserved = false; // a merge now draws a line into the pinned lane
                }
                to_parents.push(i);
            } else {
                let i = free_lane(&mut lanes);
                lanes[i] = Some(p);
                to_parents.push(i);
            }
        }
        while matches!(lanes.last(), Some(None)) {
            lanes.pop();
        }

        if idx < skip {
            refs.remove(&oid);
            continue;
        }
        let sig = c.author();
        rows.push(CommitRow {
            id: oid.to_string(),
            short: oid.to_string()[..7].to_string(),
            summary: c.summary().unwrap_or("").to_string(),
            body: preview(c.body().unwrap_or("")),
            author: sig.name().unwrap_or("?").to_string(),
            time: c.time().seconds(),
            refs: refs.remove(&oid).unwrap_or_default(),
            lane,
            pass,
            merge_in,
            from_above,
            to_parents,
            parents: c.parent_ids().map(|p| p.to_string()).collect(),
        });
    }
    Ok(rows)
}

/// First meaningful line of a commit description (trailers like Co-Authored-By are skipped), capped.
pub(crate) fn preview(body: &str) -> String {
    const TRAILERS: [&str; 3] = ["co-authored-by:", "signed-off-by:", "reviewed-by:"];
    body.lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !TRAILERS.iter().any(|t| l.to_ascii_lowercase().starts_with(t)))
        .map(|l| l.chars().take(160).collect())
        .unwrap_or_default()
}

fn free_lane(lanes: &mut Vec<Option<Oid>>) -> usize {
    match lanes.iter().position(|l| l.is_none()) {
        Some(i) => i,
        None => {
            lanes.push(None);
            lanes.len() - 1
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use git2::Signature;

    fn commit(repo: &Repository, msg: &str, parents: &[&git2::Commit], update: Option<&str>) -> Oid {
        let sig = Signature::now("T", "t@t").unwrap();
        let tree = repo.find_tree(repo.treebuilder(None).unwrap().write().unwrap()).unwrap();
        repo.commit(update, &sig, &sig, msg, &tree, parents).unwrap()
    }

    #[test]
    fn preview_skips_trailers() {
        assert_eq!(preview("\n  Why it changed.\nmore"), "Why it changed.");
        assert_eq!(preview("Co-Authored-By: x <y>\nSigned-off-by: z"), "");
        assert_eq!(preview(&"é".repeat(500)).chars().count(), 160);
    }

    #[test]
    fn linear_then_branch_and_merge() {
        let dir = std::env::temp_dir().join(format!("githydra-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let repo = Repository::init(&dir).unwrap();
        let a = commit(&repo, "a", &[], Some("refs/heads/main"));
        let ca = repo.find_commit(a).unwrap();
        let b = commit(&repo, "b", &[&ca], Some("refs/heads/main"));
        let cb = repo.find_commit(b).unwrap();
        let f = commit(&repo, "feature", &[&ca], Some("refs/heads/feature"));
        let cf = repo.find_commit(f).unwrap();
        let m = commit(&repo, "merge", &[&cb, &cf], Some("refs/heads/main"));
        repo.set_head("refs/heads/main").unwrap();

        let rows = log(&repo, 100).unwrap();
        assert_eq!(rows.len(), 4);
        let by = |s: &str| rows.iter().find(|r| r.summary == s).unwrap();
        assert_eq!(by("merge").id, m.to_string());
        assert_eq!(by("merge").to_parents.len(), 2, "merge has two parents");
        assert_eq!(by("merge").parents.len(), 2, "and names both of them as hashes");
        assert!(by("merge").parents.contains(&by("feature").id), "a merge names the branch tip it brought in");
        assert_eq!(by("b").parents, vec![by("a").id.clone()], "a plain commit names its one parent");
        assert!(by("a").parents.is_empty(), "the root commit has no parent");
        assert_ne!(by("b").lane, by("feature").lane, "parallel branches use different lanes");
        assert_eq!(by("a").merge_in.len() + usize::from(by("a").from_above), 2, "both lanes converge at a");
        assert!(by("merge").refs.iter().any(|r| r.name == "main" && r.head));
        // pinning the side branch moves it to lane 0 without drawing lines above its tip
        let pinned = log_page(&repo, 0, 100, &HashSet::new(), false, Some("branch:feature")).unwrap();
        let at = |s: &str| pinned.iter().find(|r| r.summary == s).unwrap();
        assert_eq!(at("feature").lane, 0);
        assert_ne!(at("merge").lane, 0);
        assert!(!at("merge").pass.contains(&0));
        let page = log_page(&repo, 1, 2, &HashSet::new(), false, None).unwrap();
        assert_eq!(page.len(), 2);
        assert_eq!(page[0].id, rows[1].id);
        assert_eq!(page[1].lane, rows[2].lane);
        let mut hid = HashSet::new();
        hid.insert(ref_key("branch", "feature"));
        let r2 = log_page(&repo, 0, 100, &hid, false, Some("branch:feature")).unwrap();
        assert_eq!(r2.iter().find(|r| r.summary == "merge").unwrap().lane, 0, "a hidden pin is ignored");
        assert!(r2.iter().all(|r| r.refs.iter().all(|x| x.name != "feature")));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
