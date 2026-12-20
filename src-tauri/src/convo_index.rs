//! The index behind Search conversations, kept only once you say so: what
//! your conversations said (the same prompts and replies `convo_search.rs`
//! reads, never tool output), in an SQLite full-text table in the app's data
//! folder. A pass reads each log from where the last one stopped, so after
//! the first it costs a look at each file's size. Off, the file holds
//! nothing. Until the first pass ends, searches scan the logs as before.

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant, UNIX_EPOCH};

use super::said::{excerpt, head, said};
use super::{logs, matcher, roots, under, Found, Hit, Log, Roots, Scope, MAX_LIMIT, PER_LOG};

/// The tables' version, as the file's `user_version`: 0 is off, and another
/// version is built again from the logs.
const VERSION: i64 = 1;
/// The shortest text the trigram table can look up.
const MIN_CHARS: usize = 3;
/// Bytes kept from before where a log was read to, to tell one that grew
/// from one written over.
const TAIL: u64 = 64;
/// Passes a search and a status check start are at least this far apart.
const SEARCH_GAP: Duration = Duration::from_secs(2);
const STATUS_GAP: Duration = Duration::from_secs(60);
/// How long a search waits for what was just said to be read in.
const FRESH_WAIT: Duration = Duration::from_millis(300);

const TABLES: &str = "
CREATE TABLE log (
  id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, source TEXT NOT NULL, session TEXT NOT NULL,
  cwd TEXT NOT NULL, first_prompt TEXT, size INTEGER NOT NULL, modified INTEGER NOT NULL,
  read_to INTEGER NOT NULL, tail BLOB NOT NULL);
CREATE TABLE said (
  id INTEGER PRIMARY KEY, log_id INTEGER NOT NULL, at INTEGER NOT NULL, you INTEGER NOT NULL,
  cwd TEXT, hash INTEGER NOT NULL, text TEXT NOT NULL);
CREATE INDEX said_log ON said(log_id, hash);
CREATE TABLE done (built INTEGER NOT NULL);
CREATE VIRTUAL TABLE said_fts USING fts5(text, content='said', content_rowid='id', tokenize='trigram');
CREATE TRIGGER said_in AFTER INSERT ON said BEGIN
  INSERT INTO said_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TRIGGER said_out AFTER DELETE ON said BEGIN
  INSERT INTO said_fts(said_fts, rowid, text) VALUES ('delete', old.id, old.text); END;
";
const DROP: &str = "DROP TABLE IF EXISTS said_fts; DROP TABLE IF EXISTS said;
DROP TABLE IF EXISTS log; DROP TABLE IF EXISTS done;";

/// What Settings and the search say about it.
#[derive(Serialize, Debug, Default, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub on: bool,
    /// The first pass is still to finish.
    pub building: bool,
    /// How far the pass under way is, in conversations.
    pub done: usize,
    pub total: usize,
    pub conversations: u64,
    pub messages: u64,
    pub bytes: u64,
    /// Why the last pass stopped, when it did.
    pub error: Option<String>,
}

fn fnv(parts: &[&[u8]]) -> i64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in parts.iter().flat_map(|p| p.iter().chain(&[0u8])) {
        h = (h ^ u64::from(*b)).wrapping_mul(0x100_0000_01b3);
    }
    h as i64
}

/// The index's file. It's named after the folders it reads, so a sandbox
/// with logs of its own never searches yours.
fn file(roots: &Roots) -> Result<PathBuf, String> {
    let dirs: Vec<String> = roots
        .claude
        .iter()
        .chain(&roots.codex)
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    let bytes: Vec<&[u8]> = dirs.iter().map(|d| d.as_bytes()).collect();
    Ok(crate::app_dirs::data_dir()?.join(format!("conversations-{:016x}.db", fnv(&bytes))))
}

fn text(e: rusqlite::Error) -> String {
    e.to_string()
}

fn version(c: &Connection) -> rusqlite::Result<i64> {
    c.query_row("PRAGMA user_version", [], |r| r.get(0))
}

fn connect(db: &Path) -> Result<Connection, String> {
    let c = Connection::open_with_flags(db, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(text)?;
    c.busy_timeout(Duration::from_secs(5)).map_err(text)?;
    Ok(c)
}

/// The index, or None when it's off.
fn open(db: &Path) -> Result<Option<Connection>, String> {
    if !db.exists() {
        return Ok(None);
    }
    let mut c = connect(db)?;
    match version(&c).map_err(text)? {
        0 => Ok(None),
        VERSION => Ok(Some(c)),
        _ => {
            make(&mut c)?;
            Ok(Some(c))
        }
    }
}

/// Empty tables at this version, unless another process just made them.
fn make(c: &mut Connection) -> Result<(), String> {
    let t = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(text)?;
    if version(&t).map_err(text)? != VERSION {
        t.execute_batch(DROP).map_err(text)?;
        t.execute_batch(TABLES).map_err(text)?;
        t.pragma_update(None, "user_version", VERSION)
            .map_err(text)?;
    }
    t.commit().map_err(text)
}

pub(super) fn turn_on(db: &Path) -> Result<(), String> {
    if let Some(dir) = db.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    // Yours alone to read, from before anything is in it; SQLite gives the
    // files it keeps beside it the same mode.
    let mut how = std::fs::OpenOptions::new();
    how.create(true).append(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut how, 0o600);
    how.open(db).map_err(|e| e.to_string())?;
    let mut c = connect(db)?;
    c.pragma_update(None, "journal_mode", "WAL").map_err(text)?;
    make(&mut c)
}

/// Off, and everything read forgotten. The file is emptied, not removed:
/// another process (the phone's server) may have it open.
pub(super) fn turn_off(db: &Path) -> Result<(), String> {
    if !db.exists() {
        return Ok(());
    }
    let mut c = connect(db)?;
    let t = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(text)?;
    t.execute_batch(DROP).map_err(text)?;
    t.pragma_update(None, "user_version", 0).map_err(text)?;
    t.commit().map_err(text)?;
    c.execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);")
        .map_err(text)
}

fn built(c: &Connection) -> rusqlite::Result<bool> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM done)", [], |r| r.get(0))
}

// ---- reading the logs in ----

struct Known {
    id: i64,
    size: i64,
    modified: i64,
    read_to: i64,
    tail: Vec<u8>,
}

fn known(c: &Connection, path: &str) -> Result<Option<Known>, String> {
    c.prepare_cached("SELECT id, size, modified, read_to, tail FROM log WHERE path = ?1")
        .and_then(|mut q| {
            q.query_row([path], |r| {
                Ok(Known {
                    id: r.get(0)?,
                    size: r.get(1)?,
                    modified: r.get(2)?,
                    read_to: r.get(3)?,
                    tail: r.get(4)?,
                })
            })
            .optional()
        })
        .map_err(text)
}

/// The bytes just before `at`.
fn tail_at(f: &mut File, at: u64) -> std::io::Result<Vec<u8>> {
    let from = at.saturating_sub(TAIL);
    f.seek(SeekFrom::Start(from))?;
    let mut out = Vec::new();
    f.take(at - from).read_to_end(&mut out)?;
    Ok(out)
}

struct Line {
    at: i64,
    you: bool,
    cwd: Option<String>,
    hash: i64,
    text: String,
}

/// What `log` says from byte `from` on, and where its last whole line ends:
/// one still being written waits for the next pass. None when `stop`ped.
fn read(
    f: &mut File,
    source: &str,
    from: u64,
    stop: &dyn Fn() -> bool,
) -> std::io::Result<Option<(Vec<Line>, u64)>> {
    f.seek(SeekFrom::Start(from))?;
    let mut lines = BufReader::with_capacity(1 << 16, f);
    let (mut out, mut at, mut raw) = (Vec::new(), from, Vec::new());
    loop {
        if stop() {
            return Ok(None);
        }
        raw.clear();
        let n = lines.read_until(b'\n', &mut raw)?;
        if n == 0 || raw.last() != Some(&b'\n') {
            return Ok(Some((out, at)));
        }
        at += n as u64;
        let Some(s) = serde_json::from_slice(&raw)
            .ok()
            .and_then(|v| said(source, &v))
        else {
            continue;
        };
        // On one line, so words either side of a line break are found together.
        let text = s.text.split_whitespace().collect::<Vec<_>>().join(" ");
        if !text.is_empty() {
            out.push(Line {
                at: s.at,
                you: s.role == "you",
                cwd: s.cwd,
                hash: fnv(&[s.role.as_bytes(), text.as_bytes()]),
                text,
            });
        }
    }
}

/// Bring one log up to date. False when the index was turned off meanwhile.
fn take(c: &mut Connection, log: &Log, stop: &dyn Fn() -> bool) -> Result<bool, String> {
    let path = log.path.to_string_lossy();
    // Gone or unreadable since it was listed: the next pass sees.
    let Ok(mut f) = File::open(&log.path) else {
        return Ok(true);
    };
    let Ok(meta) = f.metadata() else {
        return Ok(true);
    };
    let size = meta.len() as i64;
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos() as i64);
    let was = known(c, &path)?;
    if was
        .as_ref()
        .is_some_and(|w| w.size == size && w.modified == modified)
    {
        return Ok(true);
    }
    let grew = was.as_ref().is_some_and(|w| {
        size >= w.read_to && tail_at(&mut f, w.read_to as u64).is_ok_and(|t| t == w.tail)
    });
    let from = was
        .as_ref()
        .filter(|_| grew)
        .map_or(0, |w| w.read_to as u64);
    let Ok(read) = read(&mut f, log.source, from, stop) else {
        return Ok(true);
    };
    let Some((lines, to)) = read else {
        return Ok(false);
    };
    let Ok(tail) = tail_at(&mut f, to) else {
        return Ok(true);
    };
    let h = head(&log.path, log.source);
    let session = h.id.unwrap_or_else(|| log.session.clone());

    let t = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(text)?;
    if version(&t).map_err(text)? != VERSION {
        return Ok(false);
    }
    // Another process read it in while this one did: its work stands.
    let now = known(&t, &path)?;
    if now.as_ref().map(|k| (k.id, k.read_to)) != was.as_ref().map(|k| (k.id, k.read_to)) {
        return Ok(true);
    }
    if let Some(w) = was.as_ref().filter(|_| !grew) {
        t.execute("DELETE FROM said WHERE log_id = ?1", [w.id])
            .map_err(text)?;
    }
    let id: i64 = t
        .query_row(
            "INSERT INTO log (path, source, session, cwd, first_prompt, size, modified, read_to, tail)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT (path) DO UPDATE SET session = ?3, cwd = ?4, first_prompt = ?5,
               size = ?6, modified = ?7, read_to = ?8, tail = ?9
             RETURNING id",
            params![path, log.source, session, h.cwd.unwrap_or_default(), h.first_prompt, size, modified, to as i64, tail],
            |r| r.get(0),
        )
        .map_err(text)?;
    {
        // Codex logs a reply both as an event and as a response.
        let mut seen: HashSet<i64> = t
            .prepare_cached("SELECT hash FROM said WHERE log_id = ?1")
            .and_then(|mut q| q.query_map([id], |r| r.get(0))?.collect())
            .map_err(text)?;
        let mut add = t
            .prepare_cached("INSERT INTO said (log_id, at, you, cwd, hash, text) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
            .map_err(text)?;
        for l in lines {
            if seen.insert(l.hash) {
                add.execute(params![id, l.at, l.you, l.cwd, l.hash, l.text])
                    .map_err(text)?;
            }
        }
    }
    t.commit().map_err(text)?;
    Ok(true)
}

/// Read in what's new in every log, and forget the logs since deleted.
pub(super) fn pass(
    db: &Path,
    roots: &Roots,
    stop: &dyn Fn() -> bool,
    tell: &dyn Fn(usize, usize),
) -> Result<(), String> {
    let Some(mut c) = open(db)? else {
        return Ok(());
    };
    let all = logs(roots, &Scope::default());
    for (i, log) in all.iter().enumerate() {
        tell(i, all.len());
        if stop() || !take(&mut c, log, stop)? {
            return Ok(());
        }
    }
    tell(all.len(), all.len());
    let t = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(text)?;
    if version(&t).map_err(text)? != VERSION {
        return Ok(());
    }
    let gone: Vec<i64> = {
        let mut q = t.prepare("SELECT id, path FROM log").map_err(text)?;
        let rows = q
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
            .map_err(text)?;
        rows.flatten()
            .filter(|(_, p)| !Path::new(p).exists())
            .map(|(id, _)| id)
            .collect()
    };
    for id in gone {
        t.execute("DELETE FROM said WHERE log_id = ?1", [id])
            .and_then(|_| t.execute("DELETE FROM log WHERE id = ?1", [id]))
            .map_err(text)?;
    }
    if !built(&t).map_err(text)? {
        t.execute("INSERT INTO done VALUES (1)", []).map_err(text)?;
    }
    t.commit().map_err(text)
}

// ---- searching ----

/// `s` as one FTS5 string.
fn quoted(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}

/// Where `query` was said: as typed first, then what has all its words,
/// each newest first. None when the index can't say: it's off, still being
/// built, or the query is too short for it.
pub(super) fn find(
    db: &Path,
    query: &str,
    scope: &Scope,
    limit: usize,
) -> Result<Option<Found>, String> {
    let started = Instant::now();
    let words: Vec<&str> = query.split_whitespace().collect();
    let phrase = words.join(" ");
    let long: Vec<&str> = words
        .iter()
        .copied()
        .filter(|w| w.chars().count() >= MIN_CHARS)
        .collect();
    if phrase.chars().count() < MIN_CHARS {
        return Ok(None);
    }
    let Some(mut c) = open(db)? else {
        return Ok(None);
    };
    // One moment of it throughout, whatever a pass adds meanwhile.
    let c = c.transaction().map_err(text)?;
    if !built(&c).map_err(text)? {
        return Ok(None);
    }
    let mut run = Walk {
        scope,
        limit: limit.clamp(1, MAX_LIMIT),
        // One thread asked for: every match in it, up to the cap.
        per_log: if scope.sessions.is_some() && scope.cwds.is_none() {
            limit.clamp(1, MAX_LIMIT)
        } else {
            PER_LOG
        },
        seen: HashSet::new(),
        in_log: HashMap::new(),
        out: Found::default(),
    };
    run.walk(&c, &quoted(&phrase), &[], &phrase, false)?;
    if words.len() > 1 && !long.is_empty() && !run.out.more {
        let all: Vec<String> = long.iter().map(|w| quoted(w)).collect();
        // The longest word says the most about where it matched.
        let show = long
            .iter()
            .max_by_key(|w| w.chars().count())
            .unwrap_or(&long[0]);
        run.walk(&c, &all.join(" AND "), &words, show, true)?;
    }
    let mut out = run.out;
    let mut q = c.prepare("SELECT session, cwd FROM log").map_err(text)?;
    let rows = q
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(text)?;
    out.logs = rows
        .flatten()
        .filter(|(session, cwd)| in_scope(scope, session, cwd))
        .count();
    out.searched = out.logs;
    out.indexed = true;
    out.ms = started.elapsed().as_millis() as u64;
    Ok(Some(out))
}

fn in_scope(scope: &Scope, session: &str, cwd: &str) -> bool {
    scope.all() || scope.has(session) || scope.cwds.as_ref().is_some_and(|d| under(cwd, d))
}

struct Walk<'a> {
    scope: &'a Scope,
    limit: usize,
    per_log: usize,
    seen: HashSet<i64>,
    in_log: HashMap<i64, usize>,
    out: Found,
}

impl Walk<'_> {
    /// Add what matches `fts`, newest first, until there's enough. `words`
    /// all have to be there too (the table can't look up the short ones), and
    /// `show` is the match marked.
    fn walk(
        &mut self,
        c: &Connection,
        fts: &str,
        words: &[&str],
        show: &str,
        loose: bool,
    ) -> Result<(), String> {
        let mark = matcher(show)?;
        let short: Vec<_> = words
            .iter()
            .filter(|w| w.chars().count() < MIN_CHARS)
            .map(|w| matcher(w))
            .collect::<Result<_, _>>()?;
        let mut q = c
            .prepare(
                "SELECT s.id, s.log_id, s.cwd, l.session, l.cwd FROM said_fts
                 JOIN said s ON s.id = said_fts.rowid JOIN log l ON l.id = s.log_id
                 WHERE said_fts MATCH ?1 ORDER BY s.at DESC",
            )
            .map_err(text)?;
        let mut full = c
            .prepare(
                "SELECT l.source, s.at, s.you, s.text, l.first_prompt FROM said s
                 JOIN log l ON l.id = s.log_id WHERE s.id = ?1",
            )
            .map_err(text)?;
        let mut rows = q.query([fts]).map_err(text)?;
        while let Some(r) = rows.next().map_err(text)? {
            let (id, log): (i64, i64) = (r.get(0).map_err(text)?, r.get(1).map_err(text)?);
            let own: Option<String> = r.get(2).map_err(text)?;
            let session: String = r.get(3).map_err(text)?;
            let started: String = r.get(4).map_err(text)?;
            let cwd = own.unwrap_or(started);
            if self.in_log.get(&log).is_some_and(|n| *n >= self.per_log)
                || !in_scope(self.scope, &session, &cwd)
                || self.seen.contains(&id)
            {
                continue;
            }
            let (source, at, you, said, first_prompt): (String, i64, bool, String, Option<String>) =
                full.query_row([id], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
                })
                .map_err(text)?;
            if short.iter().any(|m| excerpt(&said, m).is_none()) {
                continue;
            }
            let Some((before, matched, after)) = excerpt(&said, &mark) else {
                continue;
            };
            if self.out.hits.len() >= self.limit {
                self.out.more = true;
                break;
            }
            self.seen.insert(id);
            *self.in_log.entry(log).or_default() += 1;
            self.out.hits.push(Hit {
                source: if source == "codex" { "codex" } else { "claude" },
                session,
                cwd,
                at,
                role: if you { "you" } else { "agent" },
                before,
                matched,
                after,
                first_prompt,
                loose,
            });
        }
        Ok(())
    }
}

// ---- keeping it current ----

#[derive(Default)]
struct Pass {
    running: bool,
    done: usize,
    total: usize,
    ended: Option<Instant>,
    error: Option<String>,
    /// Bumped to stop the pass under way.
    epoch: u64,
}

static PASS: Mutex<Pass> = Mutex::new(Pass {
    running: false,
    done: 0,
    total: 0,
    ended: None,
    error: None,
    epoch: 0,
});
static ENDED: Condvar = Condvar::new();

fn now() -> MutexGuard<'static, Pass> {
    PASS.lock().unwrap_or_else(|e| e.into_inner())
}

/// Start a pass in the background, unless one is under way or just ended.
fn freshen(db: &Path, gap: Duration) {
    let mut p = now();
    if p.running || p.ended.is_some_and(|t| t.elapsed() < gap) {
        return;
    }
    (p.running, p.done, p.total) = (true, 0, 0);
    let epoch = p.epoch;
    drop(p);
    let db = db.to_path_buf();
    let end = |error: Option<String>| {
        let mut p = now();
        (p.running, p.ended, p.error) = (false, Some(Instant::now()), error);
        ENDED.notify_all();
    };
    let started = std::thread::Builder::new()
        .name("conversation index".into())
        .spawn(move || {
            let run = pass(&db, &roots(), &|| now().epoch != epoch, &|done, total| {
                let mut p = now();
                (p.done, p.total) = (done, total);
            });
            end(run.err());
        });
    if let Err(e) = started {
        end(Some(e.to_string()));
    }
}

/// Stop the pass under way and wait for it to have.
fn halt() {
    let mut p = now();
    p.epoch += 1;
    while p.running {
        p = ENDED.wait(p).unwrap_or_else(|e| e.into_inner());
    }
    (p.ended, p.error) = (None, None);
}

/// Search the index, with what was just said read in when that's quick.
/// None: scan the logs instead.
pub(super) fn search(query: &str, scope: &Scope, limit: usize) -> Option<Found> {
    let db = file(&roots()).ok()?;
    let ready = open(&db).ok()?.is_some_and(|c| built(&c).unwrap_or(false));
    if !ready {
        return None;
    }
    freshen(&db, SEARCH_GAP);
    let _ = ENDED.wait_timeout_while(now(), FRESH_WAIT, |p| p.running);
    find(&db, query, scope, limit).ok().flatten()
}

fn status(db: &Path) -> Result<Status, String> {
    let Some(c) = open(db)? else {
        return Ok(Status::default());
    };
    let count = |sql: &str| c.query_row(sql, [], |r| r.get::<_, i64>(0)).map_err(text);
    let on_disk = |suffix: &str| {
        let mut p = db.as_os_str().to_owned();
        p.push(suffix);
        std::fs::metadata(p).map_or(0, |m| m.len())
    };
    let p = now();
    Ok(Status {
        on: true,
        building: !built(&c).map_err(text)?,
        done: p.done,
        total: p.total,
        conversations: count("SELECT count(*) FROM log")? as u64,
        messages: count("SELECT count(*) FROM said")? as u64,
        bytes: on_disk("") + on_disk("-wal"),
        error: p.error.clone(),
    })
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

/// Whether this machine keeps the index, and how far it is. On, a first pass
/// the app was quit in the middle of carries on.
#[tauri::command]
pub async fn conversation_index_status() -> Result<Status, String> {
    blocking(|| {
        let db = file(&roots())?;
        let s = status(&db)?;
        if s.on {
            freshen(&db, STATUS_GAP);
        }
        Ok(s)
    })
    .await
}

/// Start keeping the index on this machine, or stop and delete it.
#[tauri::command]
pub async fn set_conversation_index(on: bool) -> Result<Status, String> {
    blocking(move || {
        let db = file(&roots())?;
        if on {
            turn_on(&db)?;
            freshen(&db, Duration::ZERO);
        } else {
            halt();
            turn_off(&db)?;
        }
        status(&db)
    })
    .await
}

#[cfg(test)]
#[path = "convo_index_tests.rs"]
mod tests;
