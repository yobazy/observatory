//! A checkout's files: quick open (⌘P), search across them (⇧⌘F) and the
//! file tree. The walk is ripgrep's (`ignore`: .gitignore and friends are
//! honoured), the search ripgrep's searcher, the fuzzy match Helix's
//! (`nucleo-matcher`), and a watcher (`notify`) tells the app when files
//! change so the tree and its git colours stay current.

use grep_matcher::Matcher as _;
use grep_regex::RegexMatcherBuilder;
use grep_searcher::{sinks::UTF8, BinaryDetection, SearcherBuilder};
use ignore::WalkBuilder;
use nucleo_matcher::pattern::{CaseMatching, Normalization, Pattern};
use nucleo_matcher::{Config, Matcher, Utf32Str};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Runtime, State};

/// Never listed, even when nothing ignores them: tools' own state.
const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    ".next",
    ".turbo",
    ".cache",
    "target",
];

/// At most this many files in a listing; a home directory isn't a project.
const MAX_FILES: usize = 60_000;

/// How long a listing is good for without the watcher saying otherwise.
const FRESH: Duration = Duration::from_secs(30);

/// A checkout's files, and when they were listed.
type Listing = (Instant, std::sync::Arc<Vec<String>>);

#[derive(Default)]
pub struct FilesState {
    listings: Mutex<HashMap<PathBuf, Listing>>,
    watchers: Mutex<HashMap<PathBuf, notify::RecommendedWatcher>>,
}

fn skipped(name: &str) -> bool {
    SKIP_DIRS.contains(&name)
}

/// `path` inside `root`, with `/` between its parts.
fn relative(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    let parts: Vec<_> = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect();
    (!parts.is_empty()).then(|| parts.join("/"))
}

fn walker(root: &Path) -> WalkBuilder {
    let mut walk = WalkBuilder::new(root);
    // Dotfiles are files people open (.env.example, .github/…); .gitignore
    // decides, and the tools' own folders never show.
    walk.hidden(false).require_git(false).filter_entry(|e| {
        !(e.file_type().is_some_and(|t| t.is_dir()) && skipped(&e.file_name().to_string_lossy()))
    });
    walk
}

/// Every file in `root` that git wouldn't ignore, relative, sorted.
fn list(root: &Path) -> Vec<String> {
    let mut files: Vec<String> = walker(root)
        .build()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_some_and(|t| t.is_file()))
        .filter_map(|e| relative(root, e.path()))
        .take(MAX_FILES)
        .collect();
    files.sort();
    files
}

fn checkout(root: &str) -> Result<PathBuf, String> {
    let root = std::fs::canonicalize(root).map_err(|e| format!("{root}: {e}"))?;
    if !root.is_dir() {
        return Err(format!("{} isn't a folder", root.display()));
    }
    // The whole home directory, or the disk, is too much to walk.
    let home = std::env::var_os("HOME").map(PathBuf::from);
    if root.parent().is_none() || home.is_some_and(|h| h.starts_with(&root)) {
        return Err(format!("{} is too big to list", root.display()));
    }
    Ok(root)
}

impl FilesState {
    fn forget(&self, root: &Path) {
        self.listings.lock().unwrap().remove(root);
    }
}

/// The listing, walked off the async threads when it isn't fresh.
async fn listing(
    state: &State<'_, FilesState>,
    root: PathBuf,
) -> Result<std::sync::Arc<Vec<String>>, String> {
    if let Some((at, files)) = state.listings.lock().unwrap().get(&root) {
        if at.elapsed() < FRESH {
            return Ok(files.clone());
        }
    }
    let walked = tauri::async_runtime::spawn_blocking({
        let root = root.clone();
        move || std::sync::Arc::new(list(&root))
    })
    .await
    .map_err(|e| e.to_string())?;
    state
        .listings
        .lock()
        .unwrap()
        .insert(root, (Instant::now(), walked.clone()));
    Ok(walked)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Match {
    path: String,
    /// The matched characters, by index, for bold.
    hits: Vec<u32>,
    /// It was opened lately: listed first.
    recent: bool,
}

/// The files in `files` that `query` matches, best first: the recently
/// opened ones among them first, in the order they were opened (as Orca's
/// quick-open-history-ranking.ts does; THIRD_PARTY_NOTICES.md
/// has its licence), then the rest by how well they match.
fn rank(files: &[String], recent: &[String], query: &str, limit: usize) -> Vec<Match> {
    let have: HashSet<&str> = files.iter().map(String::as_str).collect();
    let recent: Vec<&String> = recent
        .iter()
        .filter(|r| have.contains(r.as_str()))
        .collect();
    if query.trim().is_empty() {
        let first: HashSet<&str> = recent.iter().map(|r| r.as_str()).collect();
        return recent
            .iter()
            .map(|p| Match {
                path: (*p).clone(),
                hits: vec![],
                recent: true,
            })
            .chain(
                files
                    .iter()
                    .filter(|f| !first.contains(f.as_str()))
                    .map(|p| Match {
                        path: p.clone(),
                        hits: vec![],
                        recent: false,
                    }),
            )
            .take(limit)
            .collect();
    }
    let mut matcher = Matcher::new(Config::DEFAULT.match_paths());
    let pattern = Pattern::parse(query, CaseMatching::Smart, Normalization::Smart);
    let mut buf = Vec::new();
    let mut score = |path: &str| -> Option<(u32, Vec<u32>)> {
        let mut hits = Vec::new();
        let s = pattern.indices(Utf32Str::new(path, &mut buf), &mut matcher, &mut hits)?;
        hits.sort_unstable();
        hits.dedup();
        Some((s, hits))
    };
    let mut out: Vec<Match> = Vec::new();
    let mut seen = HashSet::new();
    for r in &recent {
        if let Some((_, hits)) = score(r) {
            seen.insert(r.as_str());
            out.push(Match {
                path: (*r).clone(),
                hits,
                recent: true,
            });
        }
    }
    let mut rest: Vec<(u32, &String, Vec<u32>)> = files
        .iter()
        .filter(|f| !seen.contains(f.as_str()))
        .filter_map(|f| score(f).map(|(s, h)| (s, f, h)))
        .collect();
    // Best score first; a tie goes to the shorter path, then A to Z.
    rest.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then(a.1.len().cmp(&b.1.len()))
            .then(a.1.cmp(b.1))
    });
    out.extend(rest.into_iter().map(|(_, p, hits)| Match {
        path: p.clone(),
        hits,
        recent: false,
    }));
    out.truncate(limit);
    out
}

/// ⌘P: the files in `root` matching `query`.
#[tauri::command]
pub async fn quick_open(
    root: String,
    query: String,
    recent: Vec<String>,
    limit: Option<usize>,
    state: State<'_, FilesState>,
) -> Result<Vec<Match>, String> {
    let root = checkout(&root)?;
    let files = listing(&state, root).await?;
    Ok(rank(&files, &recent, &query, limit.unwrap_or(60)))
}

/// Every file in `root` (the tree's filter, @ mentions): what quick open
/// ranks, unranked.
#[tauri::command]
pub async fn all_files(root: String, state: State<'_, FilesState>) -> Result<Vec<String>, String> {
    let root = checkout(&root)?;
    Ok(listing(&state, root).await?.as_ref().clone())
}

#[derive(Serialize, Debug)]
pub struct Hit {
    path: String,
    line: u64,
    text: String,
    /// Where the matches are in `text`, in UTF-16 units (JavaScript's).
    ranges: Vec<(usize, usize)>,
}

#[derive(Serialize, Debug)]
pub struct Found {
    hits: Vec<Hit>,
    files: usize,
    /// It stopped at the limit: there's more.
    more: bool,
}

/// How much of a long line is kept.
const MAX_LINE: usize = 300;
const MAX_FILE: u64 = 2 * 1024 * 1024;

/// `byte` in `s` as a UTF-16 offset. A byte regex can match mid-character;
/// that counts from the character's start.
fn utf16(s: &str, byte: usize) -> usize {
    let mut at = byte.min(s.len());
    while !s.is_char_boundary(at) {
        at -= 1;
    }
    s[..at].encode_utf16().count()
}

fn search(
    root: &Path,
    query: &str,
    regex: bool,
    case: bool,
    limit: usize,
) -> Result<Found, String> {
    let matcher = RegexMatcherBuilder::new()
        .fixed_strings(!regex)
        .case_insensitive(!case)
        .build(query)
        .map_err(|e| e.to_string())?;
    let mut searcher = SearcherBuilder::new()
        .binary_detection(BinaryDetection::quit(b'\x00'))
        .line_number(true)
        .build();
    let mut hits = Vec::new();
    let mut files = HashSet::new();
    let mut more = false;
    let entries = walker(root)
        .max_filesize(Some(MAX_FILE))
        .build()
        .filter_map(Result::ok);
    'walk: for entry in entries {
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        let Some(path) = relative(root, entry.path()) else {
            continue;
        };
        let mut full = false;
        let _ = searcher.search_path(
            &matcher,
            entry.path(),
            UTF8(|line, text| {
                let text = text.trim_end_matches(['\n', '\r']);
                let mut ranges = Vec::new();
                let _ = matcher.find_iter(text.as_bytes(), |m| {
                    ranges.push((utf16(text, m.start()), utf16(text, m.end())));
                    true
                });
                // A long line: from a little before the first match.
                let (shown, shift) = if text.chars().count() > MAX_LINE {
                    let first = ranges.first().map_or(0, |r| r.0);
                    let skip = first.saturating_sub(40);
                    let units: Vec<u16> = text.encode_utf16().skip(skip).take(MAX_LINE).collect();
                    (String::from_utf16_lossy(&units), skip)
                } else {
                    (text.to_string(), 0)
                };
                let len = shown.encode_utf16().count();
                let ranges = ranges
                    .into_iter()
                    .map(|(a, b)| {
                        (
                            a.saturating_sub(shift).min(len),
                            b.saturating_sub(shift).min(len),
                        )
                    })
                    .filter(|(a, b)| a < b)
                    .collect();
                files.insert(path.clone());
                hits.push(Hit {
                    path: path.clone(),
                    line,
                    text: shown,
                    ranges,
                });
                full = hits.len() >= limit;
                Ok(!full)
            }),
        );
        if full {
            more = true;
            break 'walk;
        }
    }
    Ok(Found {
        hits,
        files: files.len(),
        more,
    })
}

/// ⇧⌘F: every line in `root` that has `query`: plain text unless `regex`,
/// any case unless `case`.
#[tauri::command]
pub async fn search_files(
    root: String,
    query: String,
    regex: bool,
    case: bool,
    limit: Option<usize>,
) -> Result<Found, String> {
    let root = checkout(&root)?;
    if query.is_empty() {
        return Ok(Found {
            hits: vec![],
            files: 0,
            more: false,
        });
    }
    let limit = limit.unwrap_or(1000);
    tauri::async_runtime::spawn_blocking(move || search(&root, &query, regex, case, limit))
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    name: String,
    /// From the checkout's top, with `/`.
    path: String,
    dir: bool,
    /// Git ignores it: shown dimmed.
    ignored: bool,
}

fn entries(root: &Path, dir: &Path) -> Result<Vec<Entry>, String> {
    let kept: HashSet<PathBuf> = walker(dir)
        .max_depth(Some(1))
        .build()
        .filter_map(Result::ok)
        .map(|e| e.path().to_path_buf())
        .collect();
    let mut out: Vec<Entry> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            if name == ".git" || name == ".DS_Store" {
                return None;
            }
            let path = e.path();
            let is_dir = e.file_type().ok()?.is_dir();
            Some(Entry {
                ignored: !kept.contains(&path) || (is_dir && skipped(&name)),
                path: relative(root, &path)?,
                name,
                dir: is_dir,
            })
        })
        .collect();
    // Folders first, then A to Z without regard to case, as Finder does.
    out.sort_by(|a, b| {
        b.dir
            .cmp(&a.dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(out)
}

/// The file tree: what's in `dir` (from the checkout's top; "" is the top).
#[tauri::command]
pub async fn list_dir(root: String, dir: String) -> Result<Vec<Entry>, String> {
    let root = checkout(&root)?;
    let target = if dir.is_empty() {
        root.clone()
    } else {
        root.join(&dir)
    };
    let target = std::fs::canonicalize(&target).map_err(|e| e.to_string())?;
    if !target.starts_with(&root) {
        return Err("outside the checkout".into());
    }
    entries(&root, &target)
}

/// What git says about each changed file, by path from the top: "modified",
/// "added", "deleted", "renamed", "untracked" or "conflict".
fn statuses(porcelain: &str) -> HashMap<String, &'static str> {
    let mut out = HashMap::new();
    let mut fields = porcelain.split('\0');
    while let Some(field) = fields.next() {
        if field.len() < 4 {
            continue;
        }
        let (code, path) = field.split_at(3);
        let code = code.trim_end();
        let what = match code {
            "??" => "untracked",
            c if c.contains('U') || c == "AA" || c == "DD" => "conflict",
            c if c.starts_with(['R', 'C']) || c.ends_with(['R', 'C']) => {
                // The old name comes next, as its own field.
                fields.next();
                "renamed"
            }
            c if c.contains('D') => "deleted",
            c if c.starts_with('A') => "added",
            _ => "modified",
        };
        out.insert(path.trim_end_matches('/').to_string(), what);
    }
    out
}

/// The tree's colours: each changed file's git status.
#[tauri::command]
pub async fn file_statuses(root: String) -> Result<HashMap<String, &'static str>, String> {
    let root = checkout(&root)?;
    let out = tauri::async_runtime::spawn_blocking(move || {
        std::process::Command::new("git")
            .args(["status", "--porcelain=v1", "-z", "--untracked-files=all"])
            .current_dir(&root)
            .output()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    if !out.status.success() {
        // Not a repository: nothing to colour.
        return Ok(HashMap::new());
    }
    Ok(statuses(&String::from_utf8_lossy(&out.stdout)))
}

#[derive(Serialize, Clone)]
struct Changed {
    root: String,
}

/// Watch `root`: "files-changed" goes to the window a moment after files
/// there change, once per burst.
#[tauri::command]
pub fn watch_files<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    state: State<'_, FilesState>,
) -> Result<(), String> {
    use notify::{RecursiveMode, Watcher};
    // Said back as it was asked for, so the app can tell which it is.
    let asked = root.clone();
    let root = checkout(&root)?;
    let mut watchers = state.watchers.lock().unwrap();
    if watchers.contains_key(&root) {
        return Ok(());
    }
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    let skip = root.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        // node_modules churning isn't news; .git/index is (a commit, a stage).
        let news = event.paths.iter().any(|p| {
            let rel = p.strip_prefix(&skip).unwrap_or(p);
            let mut parts = rel.components().map(|c| c.as_os_str().to_string_lossy());
            match parts.next().as_deref() {
                Some(".git") => rel.ends_with("index") || rel.ends_with("HEAD"),
                Some(first) => !skipped(first) && !parts.any(|p| skipped(&p)),
                None => false,
            }
        });
        if news {
            let _ = tx.send(());
        }
    })
    .map_err(|e| e.to_string())?;
    watcher
        .watch(&root, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    watchers.insert(root.clone(), watcher);
    let name = asked;
    let watched = root.clone();
    std::thread::spawn(move || {
        // Ends when the watcher is dropped and the sender with it.
        while rx.recv().is_ok() {
            std::thread::sleep(Duration::from_millis(250));
            while rx.try_recv().is_ok() {}
            use tauri::Manager;
            app.state::<FilesState>().forget(&watched);
            let _ = app.emit_to("main", "files-changed", Changed { root: name.clone() });
        }
    });
    Ok(())
}

#[tauri::command]
pub fn unwatch_files(root: String, state: State<'_, FilesState>) {
    if let Ok(root) = std::fs::canonicalize(&root) {
        state.watchers.lock().unwrap().remove(&root);
        state.forget(&root);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tree(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("obs-files-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for f in [
            "src/main.rs",
            "src/App.tsx",
            "src/components/Button.tsx",
            "README.md",
            ".env.example",
            "node_modules/react/index.js",
            "dist/bundle.js",
        ] {
            let path = dir.join(f);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, format!("// {f}\nconst total = cart.total;\n")).unwrap();
        }
        std::fs::write(dir.join(".gitignore"), "dist/\n").unwrap();
        dir.canonicalize().unwrap()
    }

    #[test]
    fn the_listing_honours_gitignore_and_skips_tool_folders() {
        let dir = tree("list");
        let files = list(&dir);
        assert!(files.contains(&"src/components/Button.tsx".to_string()));
        assert!(
            files.contains(&".env.example".to_string()),
            "dotfiles are listed"
        );
        assert!(!files.iter().any(|f| f.starts_with("node_modules/")));
        assert!(
            !files.iter().any(|f| f.starts_with("dist/")),
            "ignored by .gitignore"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn ranking_puts_recent_files_first_then_the_best_match() {
        let files: Vec<String> = [
            "src/App.tsx",
            "src/components/Button.tsx",
            "docs/app-notes.md",
            "README.md",
        ]
        .map(String::from)
        .to_vec();
        let got = rank(&files, &["docs/app-notes.md".into()], "app", 10);
        assert_eq!(got[0].path, "docs/app-notes.md");
        assert!(got[0].recent);
        assert_eq!(got[1].path, "src/App.tsx");
        assert!(!got.iter().any(|m| m.path == "README.md"));
        // The matched letters, for bold: "App" in src/App.tsx.
        assert_eq!(got[1].hits, vec![4, 5, 6]);
        let none = rank(&files, &["gone.md".into()], "", 2);
        assert_eq!(none.len(), 2, "an empty query lists files, up to the limit");
        assert!(
            !none.iter().any(|m| m.path == "gone.md"),
            "a recent file that's gone isn't listed"
        );
    }

    #[test]
    fn search_finds_lines_with_where_the_match_is() {
        let dir = tree("search");
        let found = search(&dir, "cart.total", false, false, 100).unwrap();
        // Five files, none from node_modules or dist.
        assert_eq!(found.files, 5);
        let hit = found.hits.iter().find(|h| h.path == "src/App.tsx").unwrap();
        assert_eq!(hit.line, 2);
        assert_eq!(hit.text, "const total = cart.total;");
        assert_eq!(hit.ranges, vec![(14, 24)]);
        let some = search(&dir, "TOTAL", false, true, 100).unwrap();
        assert!(some.hits.is_empty(), "case matters when asked");
        let limited = search(&dir, "total", false, false, 3).unwrap();
        assert_eq!(limited.hits.len(), 3);
        assert!(limited.more);
        let re = search(&dir, r"cart\.\w+", true, false, 100).unwrap();
        assert_eq!(re.files, 5);
        assert!(
            search(&dir, "(", true, false, 10).is_err(),
            "a bad regex says so"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn folders_list_first_and_ignored_ones_are_marked() {
        let dir = tree("dir");
        let top = entries(&dir, &dir).unwrap();
        let names: Vec<&str> = top.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "dist",
                "node_modules",
                "src",
                ".env.example",
                ".gitignore",
                "README.md"
            ]
        );
        assert!(top.iter().find(|e| e.name == "dist").unwrap().ignored);
        assert!(
            top.iter()
                .find(|e| e.name == "node_modules")
                .unwrap()
                .ignored
        );
        assert!(!top.iter().find(|e| e.name == "src").unwrap().ignored);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn git_statuses_read_porcelain() {
        let got = statuses(" M src/a.ts\0?? new.md\0A  added.rs\0R  new-name.ts\0old-name.ts\0 D gone.txt\0UU both.ts\0");
        assert_eq!(got["src/a.ts"], "modified");
        assert_eq!(got["new.md"], "untracked");
        assert_eq!(got["added.rs"], "added");
        assert_eq!(got["new-name.ts"], "renamed");
        assert!(!got.contains_key("old-name.ts"));
        assert_eq!(got["gone.txt"], "deleted");
        assert_eq!(got["both.ts"], "conflict");
        let copied = statuses("C  copy.ts\0orig.ts\0 M after.ts\0");
        assert_eq!(copied["copy.ts"], "renamed");
        assert!(
            !copied.contains_key("orig.ts"),
            "a copy's source is its own field"
        );
        assert_eq!(copied["after.ts"], "modified");
    }

    #[test]
    fn a_home_directory_is_too_big() {
        if let Some(home) = std::env::var_os("HOME") {
            assert!(checkout(&home.to_string_lossy()).is_err());
        }
        assert!(checkout("/").is_err());
    }
}
