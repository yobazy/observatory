//! Search what past conversations said: your prompts and the agents' replies
//! in Claude Code's and Codex's own logs on this machine, the same folders
//! the Usage view reads. A streaming grep (ripgrep's searcher) over each log,
//! newest first, on a few threads, stopping at a cap on hits or a time limit,
//! and when a newer search starts. Each matching line is read as JSON and
//! only what was said counts: tool calls, their output and what the harness
//! adds are left out. It only reads. With the index on (convo_index.rs), the
//! search goes there instead.

use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use grep_searcher::{sinks::UTF8, BinaryDetection, Searcher, SearcherBuilder};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::usage::logs_root;

#[path = "convo_search_said.rs"]
mod said;
use said::{codex_meta, excerpt, head, said};
#[path = "convo_index.rs"]
pub mod index;

/// Hits kept by default, and at most.
const LIMIT: usize = 60;
const MAX_LIMIT: usize = 300;
/// Hits kept per conversation, so one long thread doesn't fill the list.
const PER_LOG: usize = 3;
/// How long one search may take.
const TIMEOUT: Duration = Duration::from_secs(4);

/// Bumped by every search; a search stops when it isn't the latest.
static GENERATION: AtomicU64 = AtomicU64::new(0);

/// Which conversations to look in: these sessions, and those run in these
/// folders. Neither set: all of them.
#[derive(Deserialize, Default, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Scope {
    /// Claude Code session ids, Codex thread ids.
    pub sessions: Option<Vec<String>>,
    /// Conversations run in these folders, or below them.
    pub cwds: Option<Vec<String>>,
}

impl Scope {
    fn all(&self) -> bool {
        self.sessions.is_none() && self.cwds.is_none()
    }
    fn has(&self, session: &str) -> bool {
        self.sessions
            .as_ref()
            .is_some_and(|s| s.iter().any(|x| x == session))
    }
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    /// "claude" or "codex".
    pub source: &'static str,
    pub session: String,
    pub cwd: String,
    /// When it was said (Unix seconds), 0 when the log doesn't say.
    pub at: i64,
    /// "you" or "agent".
    pub role: &'static str,
    /// The line around the match: `before`, the match, `after`, on one line.
    pub before: String,
    pub matched: String,
    pub after: String,
    /// The conversation's first prompt you typed, when found.
    pub first_prompt: Option<String>,
    /// It has the query's words, but not as typed.
    pub loose: bool,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub hits: Vec<Hit>,
    /// Logs looked through.
    pub searched: usize,
    /// Logs in scope.
    pub logs: usize,
    /// Stopped at the cap on hits: there may be more.
    pub more: bool,
    pub timed_out: bool,
    /// A newer search started, so this one stopped early.
    pub stale: bool,
    /// From the index, not a scan.
    pub indexed: bool,
    pub ms: u64,
}

/// Where each kind of log lives.
pub(crate) struct Roots {
    pub claude: Option<PathBuf>,
    pub codex: Vec<PathBuf>,
}

fn roots() -> Roots {
    let codex = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".codex")));
    Roots {
        claude: logs_root(),
        codex: codex
            .map(|c| vec![c.join("sessions"), c.join("archived_sessions")])
            .unwrap_or_default(),
    }
}

struct Log {
    path: PathBuf,
    source: &'static str,
    session: String,
    /// A Codex log's folder, read from its first line when the scope needs it.
    cwd: Option<String>,
    /// In scope by its folder's name alone, which only roughly says where it
    /// ran: each line's own cwd has to say so too.
    check_cwd: bool,
    modified: SystemTime,
}

/// Claude Code's folder name for a cwd: every character that isn't a letter
/// or a digit as `-`.
fn folder_of(cwd: &str) -> String {
    cwd.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

/// `cwd` is one of `dirs` or inside one.
pub(crate) fn under(cwd: &str, dirs: &[String]) -> bool {
    dirs.iter().any(|d| {
        let d = d.trim_end_matches('/');
        !d.is_empty() && (cwd == d || cwd.strip_prefix(d).is_some_and(|r| r.starts_with('/')))
    })
}

fn modified(p: &Path) -> SystemTime {
    std::fs::metadata(p)
        .and_then(|m| m.modified())
        .unwrap_or(SystemTime::UNIX_EPOCH)
}

fn jsonl(p: &Path) -> bool {
    p.extension().is_some_and(|e| e == "jsonl") && p.is_file()
}

/// A Codex rollout's thread id, from its name: `rollout-<time>-<id>.jsonl`.
fn codex_id(p: &Path) -> String {
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
    match stem.char_indices().rev().nth(35) {
        Some((at, _)) if stem.len() > 36 => stem[at..].to_string(),
        _ => stem.to_string(),
    }
}

/// Every log in scope, newest first.
fn logs(roots: &Roots, scope: &Scope) -> Vec<Log> {
    let mut out = Vec::new();
    if let Some(root) = &roots.claude {
        let folders: Vec<String> = scope
            .cwds
            .iter()
            .flatten()
            .map(|d| folder_of(d.trim_end_matches('/')))
            .collect();
        for dir in std::fs::read_dir(root).into_iter().flatten().flatten() {
            let name = dir.file_name().to_string_lossy().into_owned();
            // A folder below one asked for shares its start; the lines' own
            // cwd says for sure.
            let by_folder = folders
                .iter()
                .any(|f| name == *f || name.starts_with(&format!("{f}-")));
            for file in std::fs::read_dir(dir.path())
                .into_iter()
                .flatten()
                .flatten()
            {
                let path = file.path();
                let session = path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_string();
                let listed = scope.has(&session);
                if !jsonl(&path) || !(scope.all() || listed || by_folder) {
                    continue;
                }
                out.push(Log {
                    modified: modified(&path),
                    path,
                    source: "claude",
                    session,
                    cwd: None,
                    check_cwd: !scope.all() && !listed,
                });
            }
        }
    }
    let mut codex = Vec::new();
    for root in &roots.codex {
        walk(root, 4, &mut codex);
    }
    for path in codex {
        let session = codex_id(&path);
        let cwd = match &scope.cwds {
            Some(dirs) if !scope.has(&session) => match codex_meta(&path).1 {
                Some(c) if under(&c, dirs) => Some(c),
                _ => continue,
            },
            _ if scope.all() || scope.has(&session) => None,
            _ => continue,
        };
        out.push(Log {
            modified: modified(&path),
            path,
            source: "codex",
            session,
            cwd,
            check_cwd: false,
        });
    }
    out.sort_by_key(|l| std::cmp::Reverse(l.modified));
    out
}

fn walk(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if jsonl(&p) {
            out.push(p);
        } else if depth > 0 && p.is_dir() {
            walk(&p, depth - 1, out);
        }
    }
}

fn matcher(pattern: &str) -> Result<RegexMatcher, String> {
    RegexMatcherBuilder::new()
        .fixed_strings(true)
        .case_insensitive(true)
        .build(pattern)
        .map_err(|e| e.to_string())
}

/// The query as it's written inside a JSON string, so the grep can find it
/// in the raw line: a quote or a backslash in it is escaped there.
fn in_json(query: &str) -> String {
    let s = serde_json::to_string(query).unwrap_or_default();
    s[1..s.len() - 1].to_string()
}

struct Run<'a> {
    raw: RegexMatcher,
    text: RegexMatcher,
    scope: &'a Scope,
    limit: usize,
    deadline: Instant,
    generation: Option<u64>,
    hits: Mutex<Vec<Hit>>,
    count: AtomicUsize,
    more: AtomicBool,
    timed_out: AtomicBool,
    stale: AtomicBool,
    searched: AtomicUsize,
}

impl Run<'_> {
    /// Time to stop, and why noted.
    fn done(&self) -> bool {
        if self.count.load(Ordering::Relaxed) >= self.limit {
            self.more.store(true, Ordering::Relaxed);
            return true;
        }
        if Instant::now() > self.deadline {
            self.timed_out.store(true, Ordering::Relaxed);
            return true;
        }
        if self
            .generation
            .is_some_and(|g| GENERATION.load(Ordering::Relaxed) != g)
        {
            self.stale.store(true, Ordering::Relaxed);
            return true;
        }
        false
    }

    fn search(&self, log: &Log, searcher: &mut Searcher) {
        let mut found: Vec<Hit> = Vec::new();
        let mut seen = HashSet::new();
        // One thread asked for: every match in it, up to the cap.
        let cap = if self.scope.sessions.is_some() && self.scope.cwds.is_none() {
            self.limit
        } else {
            PER_LOG
        };
        let _ = searcher.search_path(
            &self.raw,
            &log.path,
            UTF8(|_, line| {
                if self.done() {
                    return Ok(false);
                }
                let Ok(v) = serde_json::from_str::<Value>(line) else {
                    return Ok(true);
                };
                let Some(s) = said(log.source, &v) else {
                    return Ok(true);
                };
                if let (true, Some(dirs), Some(cwd)) = (log.check_cwd, &self.scope.cwds, &s.cwd) {
                    if !under(cwd, dirs) {
                        return Ok(true);
                    }
                }
                // Codex logs a reply both as an event and as a response.
                if !seen.insert((s.role, s.text.clone())) {
                    return Ok(true);
                }
                let Some((before, matched, after)) = excerpt(&s.text, &self.text) else {
                    return Ok(true);
                };
                found.push(Hit {
                    source: log.source,
                    session: log.session.clone(),
                    cwd: s.cwd.or_else(|| log.cwd.clone()).unwrap_or_default(),
                    at: s.at,
                    role: s.role,
                    before,
                    matched,
                    after,
                    first_prompt: None,
                    loose: false,
                });
                Ok(found.len() < cap)
            }),
        );
        self.searched.fetch_add(1, Ordering::Relaxed);
        if found.len() >= self.limit {
            self.more.store(true, Ordering::Relaxed);
        }
        if found.is_empty() {
            return;
        }
        let h = head(&log.path, log.source);
        for hit in &mut found {
            hit.first_prompt = h.first_prompt.clone();
            if hit.cwd.is_empty() {
                hit.cwd = h.cwd.clone().unwrap_or_default();
            }
            if let Some(id) = &h.id {
                hit.session = id.clone();
            }
        }
        let n = found.len();
        self.hits
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .extend(found);
        self.count.fetch_add(n, Ordering::Relaxed);
    }
}

/// The search itself, over `roots`. `generation`: stop when a newer search
/// has started.
pub(crate) fn search_in(
    roots: &Roots,
    query: &str,
    scope: &Scope,
    limit: usize,
    timeout: Duration,
    generation: Option<u64>,
) -> Result<Found, String> {
    let started = Instant::now();
    let query = query.trim();
    if query.chars().count() < 2 {
        return Ok(Found::default());
    }
    let all = logs(roots, scope);
    let run = Run {
        raw: matcher(&in_json(query))?,
        text: matcher(query)?,
        scope,
        limit: limit.clamp(1, MAX_LIMIT),
        deadline: started + timeout,
        generation,
        hits: Mutex::new(Vec::new()),
        count: AtomicUsize::new(0),
        more: AtomicBool::new(false),
        timed_out: AtomicBool::new(false),
        stale: AtomicBool::new(false),
        searched: AtomicUsize::new(0),
    };
    let next = AtomicUsize::new(0);
    let workers = std::thread::available_parallelism()
        .map_or(4, |n| n.get())
        .clamp(1, 8)
        .min(all.len().max(1));
    std::thread::scope(|s| {
        for _ in 0..workers {
            s.spawn(|| {
                let mut searcher = SearcherBuilder::new()
                    .binary_detection(BinaryDetection::quit(b'\x00'))
                    .line_number(true)
                    .build();
                loop {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    if i >= all.len() || run.done() {
                        break;
                    }
                    run.search(&all[i], &mut searcher);
                }
            });
        }
    });
    let mut hits = run.hits.into_inner().unwrap_or_else(|e| e.into_inner());
    hits.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| a.session.cmp(&b.session)));
    hits.truncate(run.limit);
    Ok(Found {
        hits,
        searched: run.searched.load(Ordering::Relaxed),
        logs: all.len(),
        more: run.more.load(Ordering::Relaxed),
        timed_out: run.timed_out.load(Ordering::Relaxed),
        stale: run.stale.load(Ordering::Relaxed),
        indexed: false,
        ms: started.elapsed().as_millis() as u64,
    })
}

/// Something you typed in a conversation.
pub(crate) struct Typed {
    pub at: i64,
    pub session: String,
    pub text: String,
    /// The conversation's first: what it was started with.
    pub first: bool,
}

/// What was typed since `since` (Unix seconds) in the conversations run in
/// `dirs` or below them, and in none of `but`.
pub(crate) fn typed_in(dirs: &[String], but: &[String], since: i64) -> Vec<Typed> {
    typed_under(&roots(), dirs, but, since)
}

pub(crate) fn typed_under(
    roots: &Roots,
    dirs: &[String],
    but: &[String],
    since: i64,
) -> Vec<Typed> {
    let scope = Scope {
        sessions: None,
        cwds: Some(dirs.to_vec()),
    };
    let from = UNIX_EPOCH + Duration::from_secs(since.max(0) as u64);
    let mut out: Vec<Typed> = Vec::new();
    for log in logs(roots, &scope)
        .into_iter()
        .filter(|l| l.modified >= from)
    {
        let Ok(f) = std::fs::File::open(&log.path) else {
            continue;
        };
        let mut first = true;
        for line in BufReader::new(f).split(b'\n').map_while(Result::ok) {
            let line = serde_json::from_slice(&line).ok();
            let Some(s) = line.and_then(|v| said(log.source, &v)) else {
                continue;
            };
            if s.role != "you" {
                continue;
            }
            let first = std::mem::replace(&mut first, false);
            // A line that doesn't say where it ran isn't known to be in them.
            let cwd = s.cwd.or_else(|| log.cwd.clone()).unwrap_or_default();
            if s.at < since || !under(&cwd, dirs) || under(&cwd, but) {
                continue;
            }
            // Codex writes some twice, and a forked log has the same again.
            if out.iter().any(|o| o.at == s.at && o.text == s.text) {
                continue;
            }
            out.push(Typed {
                at: s.at,
                session: log.session.clone(),
                text: s.text,
                first,
            });
        }
    }
    out
}

/// ⌘K's Search conversations: where `query` was said, in any case, newest
/// first. `scope` narrows it to some sessions or folders.
#[tauri::command]
pub async fn search_conversations(
    query: String,
    scope: Option<Scope>,
    limit: Option<usize>,
) -> Result<Found, String> {
    let generation = GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let (scope, limit) = (scope.unwrap_or_default(), limit.unwrap_or(LIMIT));
        if let Some(found) = index::search(&query, &scope, limit) {
            return Ok(found);
        }
        search_in(&roots(), &query, &scope, limit, TIMEOUT, Some(generation))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "convo_search_tests.rs"]
mod tests;
