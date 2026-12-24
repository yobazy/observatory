//! Closing a thread's usage-limit menu so a message can go in: only with room
//! in its plan again, only the menu known word for word (limit_menu.rs), and
//! only by one at a time, for the app, the serve and the auto-continue may all
//! want to at once. Answers whether a message may be typed now; when it may
//! not, no key was pressed but, at most, the one that closes the menu.

use super::lease;
use super::limit_menu::{limit_menu, Menu, CLOSE};
use super::limit_stop::Left;
use super::rules::Screen;
use super::screen::{prompt_now, Tail};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// How long one has a thread's menu to itself: longer than closing it takes.
const CLAIM: i64 = 20_000;
/// And after it's closed, for its message to be typed and sent.
const TYPING: i64 = 5_000;
/// How long the menu may take to go, looked at this often.
const GOES_IN: Duration = Duration::from_secs(4);
const LOOK: Duration = Duration::from_millis(150);

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum Opened {
    /// There's no menu.
    None,
    /// It was up, and it's closed: the input box is empty.
    Open,
    /// It's up and stays up: the plan has no room till then, ms, if known.
    Full { until: Option<i64> },
    /// It's up, or something else is in the box: it needs the user.
    Odd { why: String },
    /// Another is at it now.
    Busy,
}

/// A thread's terminal, as this needs it.
pub trait Terminal {
    async fn tail(&self) -> Option<Tail>;
    async fn press(&self, keys: &str) -> Result<(), String>;
}

/// Who has which thread's menu, in a file every process on the machine reads.
pub struct Claims(PathBuf);

impl Claims {
    pub fn new(dir: &Path, key: &str) -> Claims {
        Claims(dir.join(format!("limit-menu-{key}.json")))
    }

    fn read(&self) -> BTreeMap<String, i64> {
        std::fs::read_to_string(&self.0)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    /// Under the file's lock; false when it can't be written, so nobody acts
    /// on a claim the others can't see.
    fn change(&self, now: i64, f: impl FnOnce(&mut BTreeMap<String, i64>) -> bool) -> bool {
        lease::exclusive(&self.0.with_extension("json.lock"), || {
            let mut all = self.read();
            all.retain(|_, until| *until > now);
            let ok = f(&mut all);
            let text = serde_json::to_string(&all).unwrap_or_default();
            ok && std::fs::write(&self.0, text).is_ok()
        })
    }

    /// Have `agent`'s menu, unless another has.
    pub fn take(&self, agent: &str, now: i64) -> bool {
        self.change(now, |all| {
            let free = !all.contains_key(agent);
            if free {
                all.insert(agent.into(), now + CLAIM);
            }
            free
        })
    }

    pub fn taken(&self, agent: &str, now: i64) -> bool {
        self.read().get(agent).is_some_and(|until| *until > now)
    }

    /// Done with it: for a moment more when a message is to follow.
    fn done(&self, agent: &str, now: i64, typing: bool) {
        self.change(now, |all| {
            all.remove(agent);
            if typing {
                all.insert(agent.into(), now + TYPING);
            }
            true
        });
    }
}

fn odd(why: &str) -> Opened {
    Opened::Odd { why: why.into() }
}

pub const UNREAD: &str = "its screen can't be read";

/// Close `agent`'s limit menu if it's up and `left` says there's room.
/// `stopped`: its log says it's at a limit (`without`).
pub async fn open(
    term: &impl Terminal,
    claims: &Claims,
    agent: &str,
    left: Left,
    stopped: bool,
) -> Opened {
    let now = || chrono::Utc::now().timestamp_millis();
    if claims.taken(agent, now()) {
        return Opened::Busy;
    }
    let Some(tail) = term.tail().await else {
        return odd(UNREAD);
    };
    match (limit_menu(&tail), left) {
        (Menu::Gone, _) => return without(&tail, stopped),
        (Menu::Odd(why), _) => return odd(why),
        (Menu::Known, Left::Full(until)) => return Opened::Full { until },
        (Menu::Known, Left::Unknown) => return Opened::Full { until: None },
        (Menu::Known, Left::Room) => {}
    }
    if !claims.take(agent, now()) {
        return Opened::Busy;
    }
    let got = close(term, stopped).await;
    claims.done(agent, now(), got == Opened::Open);
    got
}

/// No menu known here is up. For a thread stopped at a limit only an empty
/// input box says so: anything else may be a menu in new words, or what
/// someone typed, which a message would be added to.
fn without(tail: &Tail, stopped: bool) -> Opened {
    match prompt_now(tail) {
        _ if !stopped => Opened::None,
        Screen::Idle => Opened::None,
        Screen::Draft => {
            odd("there's something in its input box, or a menu Observatory doesn't know")
        }
        Screen::Unknown => odd(UNREAD),
    }
}

/// The key goes only on a screen read since this one had the menu to itself:
/// someone may have answered it, and something else come up, meanwhile.
async fn close(term: &impl Terminal, stopped: bool) -> Opened {
    let shown = term.tail().await;
    match shown.as_ref().map(limit_menu) {
        Some(Menu::Known) => {}
        Some(Menu::Gone) => return shown.map_or(odd(UNREAD), |t| without(&t, stopped)),
        Some(Menu::Odd(why)) => return odd(why),
        None => return odd(UNREAD),
    }
    if let Err(e) = term.press(CLOSE).await {
        return odd(&format!("its menu couldn't be closed ({e})"));
    }
    let until = tokio::time::Instant::now() + GOES_IN;
    loop {
        tokio::time::sleep(LOOK).await;
        let shown = term.tail().await;
        let seen = shown.map(|t| (limit_menu(&t), prompt_now(&t)));
        if seen == Some((Menu::Gone, Screen::Idle)) {
            return Opened::Open;
        }
        if tokio::time::Instant::now() >= until {
            return match seen {
                Some((Menu::Gone, _)) => {
                    odd("its limit menu closed, but its input box isn't empty")
                }
                Some((Menu::Odd(why), _)) => odd(why),
                Some((Menu::Known, _)) => odd("its limit menu didn't close"),
                None => odd(UNREAD),
            };
        }
    }
}
