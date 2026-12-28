//! The assistant moving the app (S175): `observatory app state` says what's on
//! each connected app's screen and what waits on you, and `observatory app
//! open …` opens a thread, project, page or setting on the one you wrote from.
//!
//! - **An app says it's here** over its own connection, and tells this
//!   serve each message it types to the assistant, just before it does
//!   (`assistant_app`).
//! - **The assistant asks** on a socket of its own, `assistant.sock`, that only
//!   this user can open. Not the agents' (spawn_on/): that one needs a token
//!   threads on this machine may not have, and may be held by the Mac app,
//!   which hears from no other app.
//! - **The app decides.** It has every machine's threads, and knows what's on
//!   screen and whether you've touched it since: this serve hands it the name
//!   (`observatory://assistant-app`) and prints what it says happened
//!   (src/nebula/appDrive.ts, mobile/src/nebula/appDrive.ts).
//! - **Only from your words.** `open` runs only while the newest message in the
//!   assistant's log (turn.rs) is one an app says it sent. Another thread's
//!   message (`nebula ask`), a timer or a notice opens nothing.
//! - **`tell` and `answer` (S176)** write to a thread on this machine, by the
//!   same rule, after five seconds with Undo (act.rs).

mod act;
pub mod cli;
mod find;
mod log;
mod turn;

#[cfg(test)]
mod act_tests;
#[cfg(test)]
mod tests;

use crate::daemon::Sink;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::future::Future;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, Weak};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt};
use tokio::sync::oneshot;

/// What an app hears an ask as.
pub const EVENT: &str = "observatory://assistant-app";
/// The apps and messages remembered.
const MOST_APPS: usize = 12;
const MOST_SAID: usize = 40;
/// A message reaches the log this soon after its app says it's typing it.
const LANDS_MS: i64 = 60_000;
/// How long a command waits for the log to catch up.
const LOG_WAIT: Duration = Duration::from_secs(3);
/// The app's clock isn't in this: both times are this machine's, but the log's
/// is the CLI's own.
const EARLY_MS: i64 = 2_000;
/// A message opens things for this long.
const FRESH_MS: i64 = 10 * 60_000;
/// An app that's asleep (a locked phone) doesn't answer.
const APP_WAIT: Duration = Duration::from_secs(5);
const MAX_LINE: u64 = 16 << 10;
/// Enough to tell two messages apart.
const COMPARED: usize = 4_000;

/// An app as it introduces itself: `device` is its own id for this run.
#[derive(Clone, Debug, Deserialize)]
pub struct Here {
    pub device: String,
    pub name: String,
}

/// A message, with the app it's from: a connection made anew may not have
/// said yet.
#[derive(Clone, Debug, Deserialize)]
pub struct Said {
    #[serde(flatten)]
    pub from: Here,
    pub text: String,
}

/// What an app tells this serve (`assistant_app`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Note {
    /// It's connected.
    Here(Here),
    /// It's about to type this to the assistant.
    Said(Said),
    /// Its answer to ask `id`.
    Did {
        id: u64,
        device: String,
        answer: Value,
    },
    /// You pressed Undo on act `id` (act.rs).
    Undo { id: u64 },
}

/// What the assistant asks for.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "ask", rename_all = "lowercase")]
pub enum Ask {
    State,
    Open { what: What, name: String },
    Tell { thread: String, text: String },
    Answer { thread: String, picks: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum What {
    Thread,
    Project,
    Page,
    Setting,
}

struct App {
    here: Here,
    /// Its connection; gone with it.
    sink: Weak<dyn Sink>,
}

struct Heard {
    device: String,
    text: String,
    at: i64,
}

#[derive(Default)]
pub struct Apps {
    /// The newest last.
    list: Vec<App>,
    said: Vec<Heard>,
    asked: HashMap<u64, (String, oneshot::Sender<Value>)>,
}

fn compared(text: &str) -> String {
    turn::one_line(text).chars().take(COMPARED).collect()
}

impl Apps {
    fn here(&mut self, here: Here, sink: &Arc<dyn Sink>) {
        self.list
            .retain(|a| a.here.device != here.device && a.sink.strong_count() > 0);
        self.list.push(App {
            here,
            sink: Arc::downgrade(sink),
        });
        let over = self.list.len().saturating_sub(MOST_APPS);
        self.list.drain(..over);
    }

    fn heard(&mut self, said: Said, now: i64) {
        self.said.push(Heard {
            device: said.from.device,
            text: compared(&said.text),
            at: now,
        });
        let over = self.said.len().saturating_sub(MOST_SAID);
        self.said.drain(..over);
    }

    /// The app that sent the message the assistant is answering.
    fn wrote(&self, newest: &turn::Heard, now: i64) -> Result<String, String> {
        if now - newest.at > FRESH_MS {
            return Err("the user's message is over ten minutes old".into());
        }
        let text = compared(&newest.text);
        self.said
            .iter()
            .rev()
            .find(|s| s.text == text && (s.at - EARLY_MS..=s.at + LANDS_MS).contains(&newest.at))
            .map(|s| s.device.clone())
            .ok_or_else(|| {
                "the newest message to you wasn't sent from one of the user's apps".into()
            })
    }

    /// Only the app that was asked answers.
    fn did(&mut self, id: u64, device: &str, answer: Value) {
        if self.asked.get(&id).is_some_and(|(d, _)| d == device) {
            if let Some((_, tx)) = self.asked.remove(&id) {
                let _ = tx.send(answer);
            }
        }
    }

    /// The last message an app sent isn't what's `newest` in the log, and
    /// may still be on its way there.
    fn behind(&self, newest: &turn::Heard, now: i64) -> bool {
        self.sent_lately(now)
            && self
                .said
                .last()
                .is_some_and(|s| s.text != compared(&newest.text) || newest.at < s.at - EARLY_MS)
    }

    /// An app has sent the assistant something since `of`.
    fn newer(&self, of: &turn::Heard) -> bool {
        self.said
            .last()
            .is_some_and(|s| s.at - EARLY_MS > of.at && s.text != compared(&of.text))
    }

    fn sent_lately(&self, now: i64) -> bool {
        self.said.last().is_some_and(|s| now - s.at < LANDS_MS)
    }

    fn live(&self) -> Vec<(Here, Arc<dyn Sink>)> {
        self.list
            .iter()
            .rev()
            .filter_map(|a| Some((a.here.clone(), a.sink.upgrade()?)))
            .collect()
    }
}

fn apps() -> MutexGuard<'static, Apps> {
    static APPS: OnceLock<Mutex<Apps>> = OnceLock::new();
    APPS.get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// `assistant_app`: what an app says. True once it's taken; for an Undo,
/// when it was in time.
pub fn note(it: Note, sink: &Arc<dyn Sink>) -> bool {
    match it {
        Note::Here(app) => apps().here(app, sink),
        Note::Said(said) => {
            let mut a = apps();
            a.here(said.from.clone(), sink);
            a.heard(said, now());
        }
        Note::Did { id, device, answer } => apps().did(id, &device, answer),
        Note::Undo { id } => return act::undo(id),
    }
    true
}

/// Hand `ask` to one app; none when it doesn't answer.
async fn put(to: &Here, sink: &Arc<dyn Sink>, ask: &Ask) -> Option<Value> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = oneshot::channel();
    apps().asked.insert(id, (to.device.clone(), tx));
    sink.emit(EVENT, json!({ "id": id, "ask": ask }));
    let got = tokio::time::timeout(APP_WAIT, rx).await;
    apps().asked.remove(&id);
    got.ok()?.ok()
}

/// The message the assistant is answering, and the app that sent it. Its log is
/// written a moment behind it: until the last message an app sent is there,
/// what's newest in it may be the one before, from another app.
async fn written(agent: &str) -> Result<(String, turn::Heard), String> {
    let session = super::watch::session_of(agent).ok_or("your conversation can't be read")?;
    let until = tokio::time::Instant::now() + LOG_WAIT;
    loop {
        let newest = turn::newest(&session);
        let from = {
            let a = apps();
            match &newest {
                Ok(n) if !a.behind(n, now()) => return a.wrote(n, now()).map(|d| (d, n.clone())),
                Err(why) if !a.sent_lately(now()) => return Err(why.clone()),
                Ok(_) => Err("a newer message from the user hasn't reached you yet".to_string()),
                Err(why) => Err(why.clone()),
            }
        };
        if tokio::time::Instant::now() >= until {
            return from;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

const NONE_OPEN: &str = "no Observatory app is open and answering, so read context.md instead";

/// Every app's screen, and from the one you wrote on (else the newest that
/// answers) what waits, the pull requests and the threads.
async fn state(from: Option<String>) -> Result<Value, String> {
    let mut live = apps().live();
    live.sort_by_key(|(h, _)| Some(&h.device) != from.as_ref());
    let asks: Vec<_> = live
        .iter()
        .cloned()
        .map(|(h, sink)| tokio::spawn(async move { put(&h, &sink, &Ask::State).await }))
        .collect();
    let mut screens = vec![];
    let mut rest: Option<Value> = None;
    for ((h, _), asked) in live.iter().zip(asks) {
        let Ok(Some(Value::Object(mut got))) = asked.await else {
            continue;
        };
        screens.push(json!({
            "app": h.name,
            "wroteFrom": Some(&h.device) == from.as_ref(),
            "screen": got.remove("screen"),
        }));
        rest.get_or_insert(Value::Object(got));
    }
    let mut out = rest.ok_or(NONE_OPEN)?;
    out["apps"] = Value::Array(screens);
    Ok(out)
}

/// What to print for an ask from `agent`.
async fn answer(agent: &str, ask: &Ask, gone: impl Future<Output = ()>) -> Result<Value, String> {
    let st = super::status();
    if !st.kept || st.agent_id.as_deref() != Some(agent) {
        return Err("only the assistant can use observatory app".into());
    }
    let from = written(agent).await;
    match ask {
        Ask::State => state(from.ok().map(|(d, _)| d)).await,
        Ask::Open { .. } => open(from?.0, ask).await,
        Ask::Tell { .. } | Ask::Answer { .. } => {
            let (device, of) = from?;
            act::act(agent, &device, of, ask, gone)
                .await
                .map(Value::from)
        }
    }
}

async fn open(device: String, ask: &Ask) -> Result<Value, String> {
    let live = apps().live();
    let to = live.iter().find(|(h, _)| h.device == device);
    let (h, sink) = to.ok_or("the app the user wrote from isn't connected any more")?;
    let got = put(h, sink, ask).await;
    let got = got.ok_or("the app the user wrote from isn't answering: it may be put away")?;
    match (got["ok"].as_str(), got["err"].as_str()) {
        (Some(line), _) => Ok(json!(line)),
        (_, why) => Err(why.unwrap_or("the app couldn't say").to_string()),
    }
}

fn socket() -> PathBuf {
    crate::scope_guard::guard_dir().join("assistant.sock")
}

async fn client(stream: tokio::net::UnixStream) {
    let (read, mut write) = stream.into_split();
    let mut reader = tokio::io::BufReader::new(read).take(MAX_LINE);
    let mut line = String::new();
    let read = tokio::time::timeout(Duration::from_secs(10), reader.read_line(&mut line)).await;
    let asked = matches!(read, Ok(Ok(n)) if n > 0)
        .then(|| serde_json::from_str::<Value>(&line).ok())
        .flatten();
    let reply = match asked {
        Some(v) => match serde_json::from_value::<Ask>(v.clone()) {
            Ok(ask) => {
                // It says nothing more: its end closing is the command stopped.
                let gone = async {
                    let mut more = [0u8; 64];
                    while matches!(reader.read(&mut more).await, Ok(n) if n > 0) {}
                };
                answer(v["from"].as_str().unwrap_or(""), &ask, gone).await
            }
            Err(_) => Err("that wasn't a request Observatory reads".into()),
        },
        None => Err("that wasn't a request Observatory reads".into()),
    };
    let reply = match reply {
        Ok(ok) => json!({ "ok": ok }),
        Err(err) => json!({ "err": err }),
    };
    let _ = write.write_all(format!("{reply}\n").as_bytes()).await;
}

/// Offer the socket while this process keeps the assistant.
pub async fn listen() {
    let mut look = tokio::time::interval(Duration::from_secs(5));
    loop {
        look.tick().await;
        if !super::status().kept {
            continue;
        }
        let Ok(on) = crate::spawn_on::bind_socket(&socket()).await else {
            continue;
        };
        while super::status().kept {
            tokio::select! {
                _ = look.tick() => {}
                got = on.accept() => {
                    if let Ok((stream, _)) = got {
                        tokio::spawn(client(stream));
                    }
                }
            }
        }
    }
}
