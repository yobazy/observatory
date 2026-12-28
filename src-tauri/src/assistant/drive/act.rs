//! The assistant writing to a thread for you (S176): `observatory app tell`
//! and `app answer`. The words are held five seconds, with Undo on the app you
//! wrote from, then typed by the serve (serve/held_watch.rs), so your phone
//! can be locked meanwhile.
//!
//! The command waits for all of it, and says what happened. That's also what
//! takes it back: Stop ends the command, and a newer message to the assistant,
//! Undo, or a question that changed is looked for until the words go. Nothing
//! is kept for later: a thread that can't take them within WAIT gets nothing,
//! and a restart of the serve forgets it.

use super::find::{self, Target};
use super::log::{self, Act, End};
use super::turn::{self, Heard};
use super::{apps, now, Ask, EVENT};
use crate::assistant::{others, watch};
use crate::autoclean::{reply::asks_you, word::last_word};
use crate::serve::held::{self, State};
use serde_json::json;
use std::collections::HashMap;
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::Duration;
use tokio::sync::Notify;
use tokio::time::Instant;

/// How long Undo is there.
pub const UNDO: Duration = Duration::from_secs(5);
/// And then how long the thread has to take the words; one asleep takes most
/// of it to start.
const WAIT: Duration = Duration::from_secs(40);
/// The CLI waits a little longer than both.
pub const ALL: Duration = Duration::from_secs(75);
const LOOK: Duration = Duration::from_millis(500);
/// Messages one of yours can send.
const MOST: usize = 5;
const MAX_TEXT: usize = 8_000;

/// The messages waiting on Undo, by id.
fn undos() -> MutexGuard<'static, HashMap<u64, Arc<Notify>>> {
    static U: OnceLock<Mutex<HashMap<u64, Arc<Notify>>>> = OnceLock::new();
    let u = U.get_or_init(Mutex::default);
    u.lock().unwrap_or_else(|e| e.into_inner())
}

/// You pressed Undo: false once it's too late.
pub fn undo(id: u64) -> bool {
    let Some(n) = undos().remove(&id) else {
        return false;
    };
    n.notify_one();
    true
}

/// What your message has sent so far, so it neither repeats nor runs on.
#[derive(Default)]
pub struct Turn {
    of: Option<Heard>,
    went: Vec<(String, String)>,
}

impl Turn {
    pub fn take(&mut self, of: &Heard, to: &str, text: &str) -> Result<(), String> {
        if self.of.as_ref() != Some(of) {
            *self = Turn {
                of: Some(of.clone()),
                went: vec![],
            };
        }
        if self.went.iter().any(|(t, x)| t == to && x == text) {
            return Err("that was already sent, or taken back, for this message".into());
        }
        if self.went.len() >= MOST {
            return Err(format!(
                "one message of the user's sends {MOST} at most: say which are left, and they can ask for those"
            ));
        }
        self.went.push((to.into(), text.into()));
        Ok(())
    }

    /// It never went, and nobody took it back: it may be tried again.
    fn back(&mut self, of: &Heard, to: &str, text: &str) {
        if self.of.as_ref() == Some(of) {
            self.went.retain(|(t, x)| !(t == to && x == text));
        }
    }
}

fn this_turn() -> MutexGuard<'static, Turn> {
    static T: OnceLock<Mutex<Turn>> = OnceLock::new();
    let t = T.get_or_init(Mutex::default);
    t.lock().unwrap_or_else(|e| e.into_inner())
}

/// Words that can be typed as a message, not a command or keys.
pub fn sendable(text: &str) -> Result<String, String> {
    let text = text.trim().replace("\r\n", "\n").replace('\t', "  ");
    if text.is_empty() {
        return Err("there's nothing to say".into());
    }
    if text.len() > MAX_TEXT {
        return Err("that's too long to send this way".into());
    }
    if text.chars().any(|c| c.is_control() && c != '\n') {
        return Err("that has keys in it, not only words".into());
    }
    // Claude Code and Codex take these as commands, and # as a note to keep.
    if text.starts_with(['/', '!', '#']) {
        return Err("that would run as a command there, not be read as a message".into());
    }
    Ok(text)
}

/// Whether your message has the letter as a word of its own: "2 A", "2a".
pub fn gave(said: &str, letter: char) -> bool {
    said.split(|c: char| !c.is_alphanumeric())
        .map(|w| w.trim_start_matches(|c: char| c.is_ascii_digit()))
        .any(|w| w.eq_ignore_ascii_case(&letter.to_string()))
}

/// What `t` last said, if it's asking: the words themselves, so a question
/// that changed is seen.
async fn asking(t: &Target) -> Result<String, String> {
    let gone = || format!("{}'s conversation can't be read", t.name);
    let session = watch::session_of(&t.id).ok_or_else(gone)?;
    let path = crate::thread_edits::log_for(&session, Some(&t.kind))?.ok_or_else(gone)?;
    let codex = t.kind == "codex";
    let word = tokio::task::spawn_blocking(move || last_word(&path, codex))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|why| format!("{} {why}", t.name))?;
    if !asks_you(&word) {
        return Err(format!("{} isn't asking anything now", t.name));
    }
    Ok(word.reply)
}

fn resting(status: &str) -> bool {
    matches!(status, "finished" | "terminated" | "disconnected")
}

/// How the thread `id` is now; none when it's gone.
fn status(id: &str) -> Option<String> {
    let w = watch::world_now()?;
    let t = w.threads.into_iter().find(|t| t.id == id && !t.archived)?;
    Some(t.status)
}

struct Job {
    did: &'static str,
    to: Target,
    text: String,
    /// The reply it answers.
    reply: Option<String>,
}

async fn plan(me: &str, of: &Heard, ask: &Ask) -> Result<Job, String> {
    let (name, said) = match ask {
        Ask::Tell { thread, text } => (thread, text),
        Ask::Answer { thread, picks } => (thread, picks),
        _ => return Err("that isn't something to send".into()),
    };
    let world = watch::world_now().ok_or("nebula can't be reached")?;
    let to = find::thread(name, &world, me, &others::others())?;
    if !matches!(to.kind.as_str(), "claude" | "codex") {
        return Err(format!(
            "{} isn't a Claude Code or Codex thread, so whether it's at a question can't be told. Offer to open it instead",
            to.name
        ));
    }
    if to.status == "needs_feedback" {
        return Err(format!(
            "{} is at a prompt in its terminal, which the user answers themselves. Offer to open it instead",
            to.name
        ));
    }
    if let Ask::Tell { .. } = ask {
        let text = sendable(said)?;
        return Ok(Job {
            did: "tell",
            to,
            text,
            reply: None,
        });
    }
    if !resting(&to.status) {
        return Err(format!("{} is working, not asking", to.name));
    }
    let reply = asking(&to).await?;
    let text = find::answer(said, &find::choices(&reply), &to.name)?;
    let letters = text.chars().filter(|c| c.is_ascii_uppercase());
    for l in letters {
        if !gave(&of.text, l) {
            return Err(format!(
                "the user's message doesn't say {l}. Ask them which letter"
            ));
        }
    }
    Ok(Job {
        did: "answer",
        to,
        text,
        reply: Some(reply),
    })
}

/// Why it shouldn't go any more; none while it may.
async fn stale(job: &Job, session: &str, of: &Heard) -> Option<String> {
    let s = session.to_string();
    let newest = tokio::task::spawn_blocking(move || turn::newest(&s)).await;
    match newest {
        Ok(Ok(n)) if n == *of => {}
        Ok(Ok(_)) => return Some("the user wrote again since. Read that first".into()),
        _ => return Some("whether the user wrote again can't be told".into()),
    }
    // One they sent may not be in the log yet.
    if apps().newer(of) {
        return Some("the user wrote again since. Read that first".into());
    }
    let Some(status) = status(&job.to.id) else {
        return Some(format!("{} isn't there any more", job.to.name));
    };
    let was = job.reply.as_ref()?;
    if !resting(&status) {
        return Some(format!("{} moved on from that question", job.to.name));
    }
    match asking(&job.to).await {
        Ok(now) if now == *was => None,
        Ok(_) => Some(format!("{} asks something else now", job.to.name)),
        Err(why) => Some(why),
    }
}

enum Out {
    Sent,
    /// You took it back.
    Undone(String),
    Not(String),
}

const STOPPED: &str = "it was stopped";

async fn send(
    id: u64,
    job: &Job,
    session: &str,
    of: &Heard,
    undone: &Notify,
    gone: impl Future<Output = ()>,
) -> Out {
    tokio::pin!(gone);
    let held = tokio::time::sleep(UNDO);
    tokio::select! {
        _ = held => {}
        _ = undone.notified() => return Out::Undone("the user pressed Undo".into()),
        _ = &mut gone => return Out::Undone(STOPPED.into()),
    }
    if let Some(why) = stale(job, session, of).await {
        return Out::Not(why);
    }
    // From here Undo is too late; one pressed just now still counts.
    if undos().remove(&id).is_none() {
        return Out::Undone("the user pressed Undo".into());
    }
    let key = format!("{}{}-{id}", held::ACT, of.at);
    let ask = held::Ask {
        id: key.clone(),
        agent: job.to.id.clone(),
        text: job.text.clone(),
        files: vec![],
        // An answer never goes into a turn that began meanwhile.
        turn: job.reply.is_some(),
    };
    if let Err(e) = held::hold(ask) {
        return Out::Not(e);
    }
    let until = Instant::now() + WAIT;
    let mut stop: Option<Out> = None;
    let mut looked = Instant::now();
    loop {
        let Some(at) = held::status(vec![key.clone()]).pop() else {
            return Out::Not("it was lost on the way".into());
        };
        match at.state {
            State::Sent => return Out::Sent,
            State::Failed => return Out::Not(at.error.unwrap_or_default()),
            State::Cancelled => {
                return stop.unwrap_or_else(|| Out::Not("it was taken back".into()))
            }
            // Its keys are going in: it's told in a moment.
            State::Typing => {}
            State::Waiting => {
                if stop.is_none() && Instant::now() > until {
                    stop = Some(Out::Not(format!(
                        "{} couldn't take it: it's asking something, or has words in its input box",
                        job.to.name
                    )));
                }
                if stop.is_none() && looked.elapsed() >= LOOK {
                    looked = Instant::now();
                    stop = stale(job, session, of).await.map(Out::Not);
                }
                if stop.is_some() {
                    // Taken back only if no key has gone: the state says.
                    let now = held::status(vec![key.clone()]).pop();
                    if now.is_some_and(|v| v.state == State::Waiting) {
                        let _ = held::cancel(key.clone());
                    }
                    continue;
                }
            }
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_millis(150)) => {}
            _ = &mut gone, if stop.is_none() => {
                stop = Some(Out::Undone(STOPPED.into()));
                let _ = held::cancel(key.clone());
            }
        }
    }
}

/// Send it, and say how it went. `gone` ends when the command does.
pub async fn act(
    me: &str,
    device: &str,
    of: Heard,
    ask: &Ask,
    gone: impl Future<Output = ()>,
) -> Result<String, String> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let session = watch::session_of(me).ok_or("your conversation can't be read")?;
    let job = plan(me, &of, ask).await?;
    this_turn().take(&of, &job.to.id, &job.text)?;
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let undone = Arc::new(Notify::new());
    undos().insert(id, undone.clone());
    let tell = |what: serde_json::Value| {
        let live = apps().live();
        if let Some((_, sink)) = live.iter().find(|(h, _)| h.device == device) {
            sink.emit(EVENT, what);
        }
    };
    let name = &job.to.name;
    let words = turn::one_line(&job.text);
    let short = crate::serve::answer::clip(&words, 80);
    tell(json!({ "act": {
        "id": id, "line": format!("Telling {name}: {short}"), "ms": UNDO.as_millis() as u64,
    }}));
    let out = send(id, &job, &session, &of, &undone, gone).await;
    undos().remove(&id);
    let (end, why, line) = match &out {
        Out::Sent => (End::Done, None, format!("Sent to {name}: {short}")),
        Out::Undone(why) => (End::Undone, Some(why), format!("Not sent to {name}")),
        Out::Not(why) => (
            End::Refused,
            Some(why),
            format!("Not sent to {name}: {why}"),
        ),
    };
    if end == End::Refused {
        this_turn().back(&of, &job.to.id, &job.text);
    }
    tell(json!({ "acted": { "id": id, "line": line, "ok": end == End::Done } }));
    log::write(&Act {
        at: now(),
        said: crate::serve::answer::clip(&of.text, 300),
        did: job.did.into(),
        to: job.to.id.clone(),
        name: name.clone(),
        text: job.text.clone(),
        end,
        why: why.cloned(),
    });
    match out {
        Out::Sent => Ok(format!("Sent to {name}, in {}: {words}", job.to.project)),
        Out::Undone(why) | Out::Not(why) => Err(why),
    }
}
