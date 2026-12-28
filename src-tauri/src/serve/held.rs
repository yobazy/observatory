//! Messages from the phone that wait here for their photos and videos. The
//! phone hands one over at the tap (`hold_message`), naming its files by the
//! ids they go up under (`POST /upload?id=…`, uploads.rs), and may then be
//! locked: iOS finishes the uploads on its own, and this machine types the
//! message in once they're all here (held_watch.rs).
//!
//! Never twice: a message is known by the phone's id for it, so handing it
//! over again answers how it stands; one is written down as being typed
//! before a key goes, and one a restart caught there is said to have failed
//! rather than typed again; and one taken back stays taken back, though its
//! hand-over arrives late. A thread's messages go in the order they came.
//!
//! Kept in a file only this user reads, so a restart of the server loses none.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tokio::sync::Notify;

const HOUR: i64 = 60 * 60_000;
/// Files that haven't all come by now aren't coming.
const GIVE_UP: i64 = 24 * HOUR;
/// Once its files are in, how long its thread may be at a box that isn't
/// empty, or can't be read, before the message is given back.
const BOX_WAIT: i64 = 10 * 60_000;
/// Longer than the phone keeps an unsent message (outbox.ts, a week), so one
/// it asks about is still known.
const KEPT: i64 = 8 * 24 * HOUR;
/// How the id of one the assistant sends for you starts (assistant/drive/
/// act.rs). It goes only while its command watches over it, so a restart
/// ends it.
pub const ACT: &str = "act-";
const MAX_FILES: usize = 40;
const MAX_TEXT: usize = 1 << 20;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Waiting,
    /// Its keys are going in.
    Typing,
    Sent,
    Failed,
    Cancelled,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Message {
    pub id: String,
    pub agent: String,
    pub text: String,
    /// The ids its files go up under, in order.
    pub files: Vec<String>,
    /// Held for the end of the thread's turn (a lead's chat), not typed into it.
    pub turn: bool,
    pub state: State,
    pub error: Option<String>,
    pub at: i64,
    /// Since when it could have gone but for its thread's input box.
    #[serde(default)]
    pub blocked: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Landed {
    path: String,
    at: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Book {
    messages: Vec<Message>,
    files: BTreeMap<String, Landed>,
}

/// How a message stands, as the phone hears it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct View {
    pub id: String,
    pub state: State,
    /// Its words with the paths of the files that are here.
    pub text: String,
    pub error: Option<String>,
    /// How many of its files haven't come.
    pub missing: usize,
}

fn is_id(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}

impl Book {
    fn view(&self, m: &Message) -> View {
        View {
            id: m.id.clone(),
            state: m.state,
            text: self.text_of(m),
            error: m.error.clone(),
            missing: self.missing(m),
        }
    }

    fn missing(&self, m: &Message) -> usize {
        m.files
            .iter()
            .filter(|f| !self.files.contains_key(*f))
            .count()
    }

    /// Its words, then its files' paths, as the phone's reply box writes
    /// them. A saved file's name needs no quoting (uploads.rs safe_name).
    fn text_of(&self, m: &Message) -> String {
        let paths = m.files.iter().filter_map(|f| self.files.get(f));
        let mut out = m.text.trim().to_string();
        for p in paths {
            if !out.is_empty() {
                out.push(' ');
            }
            out.push_str(&p.path);
        }
        out
    }

    fn get(&mut self, id: &str) -> Option<&mut Message> {
        self.messages.iter_mut().find(|m| m.id == id)
    }

    pub fn status(&self, ids: &[String]) -> Vec<View> {
        let known = self.messages.iter().filter(|m| ids.contains(&m.id));
        known.map(|m| self.view(m)).collect()
    }

    fn view_of(&self, id: &str) -> Option<View> {
        self.status(&[id.to_string()]).pop()
    }

    /// Take a message. The same id again is the same message.
    pub fn hold(&mut self, ask: Ask, at: i64) -> Result<View, String> {
        if let Some(v) = self.view_of(&ask.id) {
            return Ok(v);
        }
        if !is_id(&ask.id) || !is_id(&ask.agent) || !ask.files.iter().all(|f| is_id(f)) {
            return Err("That message's id, thread or files can't be read.".into());
        }
        if ask.files.len() > MAX_FILES || ask.text.len() > MAX_TEXT {
            return Err("That message is too long, or has too many files.".into());
        }
        if ask.files.is_empty() && ask.text.trim().is_empty() {
            return Err("That message is empty.".into());
        }
        let m = Message {
            id: ask.id,
            agent: ask.agent,
            text: ask.text,
            files: ask.files,
            turn: ask.turn,
            state: State::Waiting,
            error: None,
            at,
            blocked: None,
        };
        let v = self.view(&m);
        self.messages.push(m);
        Ok(v)
    }

    /// Take it back, unless its keys are going in or went. One not known
    /// yet is noted, so its hand-over arriving late sends nothing.
    pub fn cancel(&mut self, id: &str, at: i64) -> Result<View, String> {
        match self.get(id) {
            Some(m) if matches!(m.state, State::Waiting | State::Failed) => {
                m.state = State::Cancelled
            }
            Some(_) => {}
            None if is_id(id) => self.messages.push(Message {
                id: id.to_string(),
                agent: String::new(),
                text: String::new(),
                files: Vec::new(),
                turn: false,
                state: State::Cancelled,
                error: None,
                at,
                blocked: None,
            }),
            None => return Err("That message's id can't be read.".into()),
        }
        Ok(self.view_of(id).expect("it's there"))
    }

    /// A file came up whole.
    fn land(&mut self, id: &str, path: &str, at: i64) {
        let path = path.to_string();
        self.files.insert(id.to_string(), Landed { path, at });
    }

    /// Each thread's next message, when its files are all here: what may be
    /// typed now, as far as the files go.
    pub fn ready(&self) -> Vec<Message> {
        let mut seen: Vec<&str> = Vec::new();
        let mut out = Vec::new();
        for m in &self.messages {
            if m.state != State::Waiting || seen.contains(&m.agent.as_str()) {
                continue;
            }
            seen.push(&m.agent);
            if self.missing(m) == 0 {
                out.push(Message {
                    text: self.text_of(m),
                    ..m.clone()
                });
            }
        }
        out
    }

    /// Its keys may go: false when it was taken back meanwhile.
    pub fn begin(&mut self, id: &str) -> bool {
        match self.get(id) {
            Some(m) if m.state == State::Waiting => {
                m.state = State::Typing;
                true
            }
            _ => false,
        }
    }

    pub fn finish(&mut self, id: &str, done: Result<(), String>) {
        if let Some(m) = self.get(id) {
            m.state = if done.is_ok() {
                State::Sent
            } else {
                State::Failed
            };
            m.error = done.err();
        }
    }

    /// Its thread's box isn't one to type in: back to waiting, and given
    /// back to the phone once that has gone on for long.
    pub fn box_taken(&mut self, id: &str, at: i64) {
        let Some(m) = self.get(id) else { return };
        if m.state != State::Waiting {
            return;
        }
        let since = *m.blocked.get_or_insert(at);
        if at - since > BOX_WAIT {
            m.state = State::Failed;
            m.error = Some("Something is already typed in its input box, or its screen can't be read. Check the thread, then Retry or Edit.".into());
        }
    }

    /// It waits on its thread, not on the box: that wait starts over.
    pub fn unblock(&mut self, id: &str) {
        if let Some(m) = self.get(id) {
            m.blocked = None;
        }
    }

    /// As a restart finds it: what was being typed may or may not have gone.
    fn restarted(&mut self) -> bool {
        let mut caught = false;
        for m in &mut self.messages {
            if m.state == State::Typing {
                m.state = State::Failed;
                m.error = Some("The machine restarted as it was typed, so it may be in its terminal's input. Check, then Retry or Edit.".into());
                caught = true;
            } else if m.state == State::Waiting && m.id.starts_with(ACT) {
                m.state = State::Failed;
                m.error = Some("The machine restarted before it was typed.".into());
                caught = true;
            }
        }
        caught
    }

    /// Let go of what's done and old, and of messages whose files never came.
    pub fn tidy(&mut self, at: i64) {
        self.messages.retain(|m| at - m.at < KEPT);
        self.files.retain(|_, f| at - f.at < KEPT);
        let late: Vec<String> = self
            .messages
            .iter()
            .filter(|m| m.state == State::Waiting && at - m.at > GIVE_UP && self.missing(m) > 0)
            .map(|m| m.id.clone())
            .collect();
        for id in late {
            let why = "Its photos or videos didn't arrive within a day.";
            self.finish(&id, Err(why.into()));
        }
    }
}

/// What the phone hands over.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct Ask {
    pub id: String,
    pub agent: String,
    pub text: String,
    #[serde(default)]
    pub files: Vec<String>,
    #[serde(default)]
    pub turn: bool,
}

/// The book, and the file it's written to after every change.
pub struct Held {
    path: PathBuf,
    book: Mutex<Book>,
    /// Something may be ready to go.
    pub stir: Notify,
}

impl Held {
    pub fn open(path: PathBuf) -> Held {
        let mut book: Book = std::fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        // Written at once: auto-clean reads the file (`waiting_for`).
        if book.restarted() {
            let _ = write(&path, &book);
        }
        Held {
            path,
            book: Mutex::new(book),
            stir: Notify::new(),
        }
    }

    pub fn read<T>(&self, f: impl FnOnce(&Book) -> T) -> T {
        f(&self.book.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// Change the book and write it down. A change that can't be written is
    /// undone and refused: it would be forgotten by a restart.
    pub fn change<T>(&self, f: impl FnOnce(&mut Book) -> T) -> Result<T, String> {
        let mut book = self.book.lock().unwrap_or_else(|e| e.into_inner());
        let mut next = book.clone();
        let out = f(&mut next);
        if next != *book {
            write(&self.path, &next).map_err(|e| format!("Couldn't keep the message: {e}"))?;
            *book = next;
            self.stir.notify_one();
        }
        Ok(out)
    }

    /// A file came up whole at `path`: where that id's file is. One iOS sent
    /// twice (the answer to the first was lost) keeps its first copy.
    pub fn landed(&self, id: Option<&str>, path: String, at: i64) -> Result<String, String> {
        let Some(id) = id.filter(|i| is_id(i)) else {
            return Ok(path);
        };
        let first = self.read(|b| b.files.get(id).map(|f| f.path.clone()));
        if let Some(first) = first.filter(|p| *p != path && Path::new(p).is_file()) {
            let _ = std::fs::remove_file(&path);
            return Ok(first);
        }
        self.change(|b| b.land(id, &path, at))?;
        Ok(path)
    }
}

fn write(path: &Path, book: &Book) -> std::io::Result<()> {
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
    if let Some(dir) = path.parent() {
        std::fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(dir)?;
    }
    let tmp = path.with_extension("tmp");
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(&tmp)?;
    f.write_all(&serde_json::to_vec(book)?)?;
    f.sync_all()?;
    std::fs::rename(tmp, path)
}

pub fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// Where this daemon's are written. `OBSERVATORY_HELD_DIR` is the sandbox's.
fn book_path() -> PathBuf {
    let dir = std::env::var_os("OBSERVATORY_HELD_DIR")
        .filter(|d| !d.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| crate::scope_guard::home().join(".config/observatory/held"));
    let key = crate::health::lease::daemon_key(&nebula_core::paths::socket_path());
    dir.join(format!("{key}.json"))
}

/// This daemon's held messages.
pub fn global() -> &'static Held {
    static HELD: OnceLock<Held> = OnceLock::new();
    HELD.get_or_init(|| Held::open(book_path()))
}

/// `hold_message`: how it stands, now that it's held here.
pub fn hold(message: Ask) -> Result<View, String> {
    global().change(|b| b.hold(message, now()))?
}

/// `held_messages`: how these stand, the ones known here.
pub fn status(ids: Vec<String>) -> Vec<View> {
    global().read(|b| b.status(&ids))
}

/// `cancel_held_message`: how it stands, taken back if it hadn't gone.
pub fn cancel(id: String) -> Result<View, String> {
    global().change(|b| b.cancel(&id, now()))?
}

/// The threads with a message still to come (autoclean/ leaves those be),
/// read afresh: the app asks too, and the server is the one that writes.
pub(crate) fn waiting_for() -> Vec<String> {
    let text = std::fs::read_to_string(book_path()).unwrap_or_default();
    let book: Book = serde_json::from_str(&text).unwrap_or_default();
    let live = |m: &Message| matches!(m.state, State::Waiting | State::Typing);
    let waiting = book.messages.into_iter().filter(live);
    waiting.map(|m| m.agent).collect()
}

#[cfg(test)]
#[path = "held_tests.rs"]
mod tests;
