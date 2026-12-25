//! The assistant passes your words on to a thread or a lead (S196) without a
//! prompt, only when you asked for that in your own message to it.
//!
//! The assistant only asks for it, with a command that takes nothing:
//! `observatory assistant pass-on`. It can't say to whom or what. Both were
//! settled here before it read your message: as you pressed send, the app
//! said what you wrote (`assistant_said`), and words.rs found the one thread
//! it names. So the most that text it reads can make it do is send what you
//! wrote to whom you named.
//!
//! - What you said is kept in this process's memory and nowhere else: there's
//!   no file to write, and a restart forgets it. It gets in only by the
//!   serve's own connection (serve/auth.rs).
//! - It counts for one send, for ten minutes, in the turn it began: the
//!   assistant's log must have your message as its last, with nothing since
//!   but its own work (turn.rs). Another agent's question, a check-in or a
//!   task's note begins a turn of its own.
//! - The app says it only for words you wrote in its box, not a paste
//!   (ownWords.ts).
//! - It's typed only at an empty prompt that's been read (team/watch.rs), so
//!   it answers no question there, and it starts with "[observatory]", so it's
//!   no command.
//! - Whatever doesn't fit isn't sent. The assistant can still use nebula's
//!   own commands, which ask you.

#[cfg(test)]
mod tests;
mod turn;
mod words;

use super::watch;
use crate::team::watch::{tell_once, Told};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt};
use words::Order;

/// `observatory assistant pass-on`, all there is of it.
pub const ASSISTANT: &str = "assistant";
const PASS_ON: &str = "pass-on";
/// As the assistant types it, and its settings allow it: nothing more.
pub const COMMAND: &str = "~/.config/observatory/bin/observatory assistant pass-on";

/// How long after you sent it your message can still be passed on.
const FRESH_MS: i64 = 10 * 60_000;
/// The app says it just before it types it: it's in the assistant's log this
/// soon after, or the same words there are someone else's.
const LANDS_MS: i64 = 30_000;
/// The clocks of the log and this process are the same, near enough.
const LAG_MS: i64 = 2_000;
/// How long a busy thread is waited for: under the two minutes Claude Code
/// gives a command.
const WAIT: Duration = Duration::from_secs(45);
/// This many of your messages are kept.
const MOST: usize = 8;

/// A message of yours to the assistant, as an app says it.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Said {
    pub agent: String,
    /// What's typed into the assistant's thread.
    pub text: String,
    /// Your words in it, when there's more (one that waited to be sent).
    pub words: Option<String>,
    /// How long ago you pressed send.
    pub age_ms: i64,
}

struct Kept {
    agent: String,
    text: String,
    /// When you pressed send.
    at: i64,
    /// When the app said so, as it typed it in.
    told: i64,
    order: Result<Order, String>,
    used: bool,
}

#[derive(Default)]
struct Book(VecDeque<Kept>);

impl Book {
    fn keep(&mut self, said: Said, order: Result<Order, String>, now: i64) {
        if self.0.len() == MOST {
            self.0.pop_front();
        }
        self.0.push_back(Kept {
            agent: said.agent,
            text: turn::one_line(&said.text),
            at: now - said.age_ms.max(0),
            told: now,
            order,
            used: false,
        });
    }

    /// Take the send that the message now being answered (`began`, from the
    /// log) allows. Taken, it's gone: `back` returns one that never went.
    fn take(&mut self, agent: &str, began: &turn::Began, now: i64) -> Result<Order, String> {
        let kept = self
            .0
            .iter_mut()
            .rev()
            .find(|k| k.agent == agent && k.text == began.text)
            .ok_or("this turn didn't begin with a message the user wrote in Observatory by hand (a paste doesn't count)")?;
        if now - kept.at > FRESH_MS {
            return Err("the user's message is too old by now".into());
        }
        if !(kept.told - LAG_MS..=kept.told + LANDS_MS).contains(&began.at) {
            return Err(
                "this turn didn't begin with the user's own message, only with the same words"
                    .into(),
            );
        }
        let order = kept.order.clone()?;
        if kept.used {
            return Err("the user's message was passed on already, and it goes once".into());
        }
        kept.used = true;
        Ok(order)
    }

    fn back(&mut self, agent: &str, began: &turn::Began) {
        let same = |k: &&mut Kept| k.agent == agent && k.text == began.text;
        if let Some(k) = self.0.iter_mut().rev().find(same) {
            k.used = false;
        }
    }
}

fn book() -> MutexGuard<'static, Book> {
    static B: OnceLock<Mutex<Book>> = OnceLock::new();
    let b = B.get_or_init(Mutex::default);
    b.lock().unwrap_or_else(|e| e.into_inner())
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// `assistant_said`: you pressed send on this. To whom it asks to be passed
/// is settled now, so a thread renamed later changes nothing.
pub fn said(it: Said) {
    if super::status().agent_id.as_deref() != Some(it.agent.as_str()) {
        return;
    }
    let (Some(folder), Some((world, _))) = (super::folder(), watch::now_with(&it.agent)) else {
        return;
    };
    let everyone = words::everyone(&world, &folder, &super::others::others());
    let order = words::order(it.words.as_deref().unwrap_or(&it.text), &everyone);
    book().keep(it, order, now());
}

/// What's typed into the thread.
fn line(words: &str) -> String {
    format!(
        "[observatory] the user asked their assistant to pass this on, in their own words: {words}"
    )
}

/// Pass on the message the assistant `agent` is answering: "Sent to …", or
/// why nothing went.
async fn pass_on(agent: &str) -> Result<String, String> {
    let status = super::status();
    if !status.kept || status.agent_id.as_deref() != Some(agent) {
        return Err("only the assistant passes the user's words on".into());
    }
    let (_, session) = watch::now_with(agent).ok_or("nebula can't be reached")?;
    let session = session.ok_or("your conversation can't be read")?;
    let began = tokio::task::spawn_blocking(move || turn::began(&session))
        .await
        .map_err(|e| e.to_string())??;
    let order = book().take(agent, &began, now())?;
    let again = |why: String| {
        book().back(agent, &began);
        Err(why)
    };
    // As it is now: it may have closed since you pressed send.
    let there = watch::now_with(agent)
        .and_then(|(w, _)| w.threads.into_iter().find(|t| t.id == order.to))
        .filter(|t| !t.archived);
    let Some(there) = there else {
        return again(format!("{} has closed since", order.label));
    };
    if !["claude", "codex"].contains(&there.kind.as_str()) {
        return again(format!("{} isn't a Claude Code or Codex thread, so Observatory can't tell whether it's at a question", order.label));
    }
    match tell_once(&order.to, &line(&order.words), WAIT).await {
        Ok(Told::Taken) => Ok(format!("Sent to {}: {}", order.label, order.words)),
        Ok(Told::Unsure) => Err(format!(
            "it was typed into {}, but its turn didn't begin, so it may still be in its box",
            order.label
        )),
        Ok(Told::NotNow) => again(format!(
            "{} is busy, is asking the user something, or has something typed in its box",
            order.label
        )),
        Err(e) => Err(format!("{} couldn't be reached: {e}", order.label)),
    }
}

fn socket() -> PathBuf {
    crate::scope_guard::guard_dir().join("pass-on.sock")
}

async fn answer(stream: tokio::net::UnixStream) {
    let (read, mut write) = stream.into_split();
    let mut line = String::new();
    let mut read = tokio::io::BufReader::new(read).take(1024);
    let got = tokio::time::timeout(Duration::from_secs(10), read.read_line(&mut line)).await;
    let from = got.ok().and_then(Result::ok).and_then(|_| {
        let v: Value = serde_json::from_str(&line).ok()?;
        v["from"].as_str().map(String::from)
    });
    let reply = match pass_on(from.as_deref().unwrap_or("")).await {
        Ok(sent) => json!({ "ok": sent }),
        Err(why) => json!({ "err": why }),
    };
    let _ = write.write_all(format!("{reply}\n").as_bytes()).await;
}

/// Listen for the assistant, while this process keeps it. The socket is this
/// user's only; whoever else asks on it can only have your own words go where
/// you sent them.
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
                        tokio::spawn(answer(stream));
                    }
                }
            }
        }
    }
}

/// The command. It takes nothing: what goes, and to whom, isn't the
/// assistant's to say.
pub fn run_cli(args: &[String]) -> i32 {
    if args != [PASS_ON] {
        eprintln!("observatory assistant pass-on: passes the user's own message on to the thread or lead it names. It takes nothing else.");
        return 2;
    }
    let (said, code) = match ask() {
        Ok(sent) => (sent, 0),
        Err(why) => (format!("Not sent: {why}."), 1),
    };
    println!("{said}");
    code
}

fn ask() -> Result<String, String> {
    let off = |_| "Observatory's server isn't answering".to_string();
    let from = std::env::var("NEBULA_AGENT_ID").unwrap_or_default();
    let mut on = std::os::unix::net::UnixStream::connect(socket()).map_err(off)?;
    let wait = WAIT + Duration::from_secs(60);
    on.set_read_timeout(Some(wait)).map_err(off)?;
    on.write_all(format!("{}\n", json!({ "from": from })).as_bytes())
        .map_err(off)?;
    let mut line = String::new();
    BufReader::new(on).read_line(&mut line).map_err(off)?;
    let v: Value = serde_json::from_str(&line).map_err(|_| "Observatory's server went away")?;
    match (v["ok"].as_str(), v["err"].as_str()) {
        (Some(sent), _) => Ok(sent.to_string()),
        (_, why) => Err(why.unwrap_or("Observatory's server went away").to_string()),
    }
}
