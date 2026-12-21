//! `observatory team …`, as a thread runs it. It opens the mail itself and
//! asks nebula's daemon who's who, so it works the same from every
//! provider's shell, and with Observatory closed (mail then waits for it).

use super::desk::Desk;
use super::store::{Kind, Store};
use super::{brief, kind_label, Person, KINDS};
use crate::scope_guard::{self, Scopes, Verdict};
use crate::serve::spawn::{self, Ask as Launch};
use crate::traffic;
use serde_json::json;
use std::io::Read;
use std::time::{Duration, Instant};

pub const TEAM: &str = "team";

pub const USAGE: &str = "Usage: observatory team start --kind claude|codex|cursor|pi|opencode [--worktree <branch> [--base <ref>]]
                              [--model <id>] [--effort <level>] \"<task>\"
       observatory team ask <thread> \"<question>\" [--wait <seconds>]
       observatory team send <thread> \"<message>\"
       observatory team reply <message number> \"<answer>\"
       observatory team check [--wait <seconds>]
       observatory team done \"<what you did>\"
       observatory team brief
       observatory team list

Works with other agents on this machine. <thread> is a thread's id or name, or
starter for the one that started you. Give - in place of the text to read it
from stdin, for text with quotes or backticks. Without --wait, ask returns at
once: end your turn, and the answer wakes you. brief prints the task another
thread started you on again, with how to report back.";

/// The longest `--wait`, seconds: a command that sits longer looks hung.
const MAX_WAIT: u64 = 120;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ask {
    Start {
        kind: String,
        worktree: Option<String>,
        base: Option<String>,
        model: Option<String>,
        effort: Option<String>,
        task: String,
    },
    Send {
        to: String,
        body: String,
    },
    Question {
        to: String,
        body: String,
        wait: Option<u64>,
    },
    Reply {
        id: i64,
        body: String,
    },
    Check {
        wait: Option<u64>,
    },
    Done {
        body: String,
    },
    Brief,
    List,
}

const VALUED: &[&str] = &[
    "--kind",
    "--worktree",
    "--base",
    "--model",
    "--effort",
    "--wait",
];

/// `kind` as nebula writes it, when threads of it can be worked with.
pub fn known_kind(kind: &str) -> Result<String, String> {
    let k = kind.trim().to_lowercase().replace('-', "_");
    let k = if k == "opencode" {
        "open_code".into()
    } else {
        k
    };
    if KINDS.iter().any(|(id, _)| *id == k) {
        return Ok(k);
    }
    Err(format!(
        "--kind is claude, codex, cursor, pi or opencode, not {kind}."
    ))
}

/// The words after `observatory team` as an Ask, or a line saying why not.
pub fn parse(args: &[String]) -> Result<Ask, String> {
    let (cmd, rest) = args
        .split_first()
        .ok_or("Say what to do: start, ask, send, reply, check, done, brief or list.")?;
    let takes: &[&str] = match cmd.as_str() {
        "start" => &["--kind", "--worktree", "--base", "--model", "--effort"],
        "ask" | "check" => &["--wait"],
        "send" | "reply" | "done" | "brief" | "list" => &[],
        other => return Err(format!("observatory team {other} isn't a command.")),
    };
    let mut flags: Vec<(String, String)> = Vec::new();
    let mut words: Vec<String> = Vec::new();
    let mut it = rest.iter();
    while let Some(a) = it.next() {
        // Only a flag this takes is one: "--verbose is broken" is a message.
        let (name, value) = match a.split_once('=') {
            Some((n, v)) if VALUED.contains(&n) => (n, Some(v.to_string())),
            _ => (a.as_str(), None),
        };
        if name == "--" {
            words.extend(it.by_ref().cloned());
        } else if VALUED.contains(&name) {
            if !takes.contains(&name) {
                return Err(format!("{name} isn't something team {cmd} takes."));
            }
            let value = value
                .or_else(|| it.next().cloned())
                .filter(|v| !v.trim().is_empty())
                .ok_or(format!("{name} needs a value."))?;
            flags.push((name.to_string(), value.trim().to_string()));
        } else {
            words.push(a.clone());
        }
    }
    let get = |name: &str| {
        flags
            .iter()
            .rev()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.clone())
    };
    let wait = match get("--wait") {
        Some(w) => Some(
            w.parse::<u64>()
                .map_err(|_| format!("--wait takes seconds, not {w}."))?
                .min(MAX_WAIT),
        ),
        None => None,
    };
    let target = |words: &[String], what: &str| -> Result<(String, String), String> {
        let (to, body) = words
            .split_first()
            .ok_or(format!("team {cmd} needs {what}, then the text."))?;
        Ok((to.clone(), body.join(" ")))
    };
    let nothing = |words: &[String]| match words.first() {
        Some(w) => Err(format!("team {cmd} takes nothing more, not {w}.")),
        None => Ok(()),
    };
    match cmd.as_str() {
        "start" => {
            let kind = known_kind(
                &get("--kind")
                    .ok_or("Which agent? Add --kind claude, codex, cursor, pi or opencode.")?,
            )?;
            let (worktree, base) = (get("--worktree"), get("--base"));
            if base.is_some() && worktree.is_none() {
                return Err("--base goes with --worktree <branch>.".into());
            }
            let (model, effort) = (get("--model"), get("--effort"));
            spawn::check_launch(&kind, model.as_deref(), effort.as_deref())?;
            Ok(Ask::Start {
                kind,
                worktree,
                base,
                model,
                effort,
                task: words.join(" "),
            })
        }
        "ask" => {
            let (to, body) = target(&words, "a thread")?;
            Ok(Ask::Question { to, body, wait })
        }
        "send" => {
            let (to, body) = target(&words, "a thread")?;
            Ok(Ask::Send { to, body })
        }
        "reply" => {
            let (id, body) = target(&words, "a message's number")?;
            let id = id
                .trim_matches(['[', ']', '#'])
                .parse()
                .map_err(|_| format!("team reply takes a message's number, not {id}."))?;
            Ok(Ask::Reply { id, body })
        }
        "check" => nothing(&words).map(|()| Ask::Check { wait }),
        "done" => Ok(Ask::Done {
            body: words.join(" "),
        }),
        "brief" => nothing(&words).map(|()| Ask::Brief),
        _ => nothing(&words).map(|()| Ask::List),
    }
}

impl Ask {
    /// The text it carries.
    fn body(&mut self) -> Option<&mut String> {
        match self {
            Ask::Start { task: b, .. }
            | Ask::Send { body: b, .. }
            | Ask::Question { body: b, .. }
            | Ask::Reply { body: b, .. }
            | Ask::Done { body: b } => Some(b),
            Ask::Check { .. } | Ask::Brief | Ask::List => None,
        }
    }
}

/// The guard's verdict on `command` by the thread `id`, as its hook would
/// give it. One the guard doesn't know is let through, as the hook lets it.
pub fn guard(scopes: &Scopes, id: &str, command: &str) -> Result<(), String> {
    let Some(me) = scopes.agents.iter().find(|a| a.id == id) else {
        return Ok(());
    };
    let call = json!({ "tool_name": "Bash", "tool_input": { "command": command } });
    match scope_guard::decide(scopes, me, &call, &scope_guard::home()) {
        Verdict::Allow => Ok(()),
        Verdict::Ask(why) | Verdict::Deny(why) => Err(why),
    }
}

pub fn scopes() -> Scopes {
    std::fs::read_to_string(scope_guard::scopes_path())
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

/// The map's log of who's talking to whom (S39).
fn log(from: &str, to: &str, kind: traffic::Kind, text: &str) {
    if let Err(e) = traffic::traffic_write(from.into(), to.into(), kind, text.into()) {
        eprintln!("observatory: couldn't log that: {e}");
    }
}

/// Everyone, from the daemon.
pub async fn everyone() -> Result<Vec<Person>, String> {
    let (projects, worktrees, agents) = spawn::world().await?;
    Ok(super::people(&projects, &worktrees, &agents))
}

/// What a start needs, from the command or the app.
pub struct Start {
    pub kind: String,
    pub worktree: Option<String>,
    pub base: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub task: String,
}

/// Start a teammate for `desk.me`: its thread, its brief, and the link that
/// has its starter told when it's done or stops.
pub async fn start(desk: &Desk<'_>, s: Start) -> Result<(String, String), String> {
    let task = s.task.trim();
    if task.is_empty() {
        return Err("What should it do? Give the task last, in quotes.".into());
    }
    let depth = desk.may_start()?;
    let me = desk.me;
    let own = s.worktree.as_deref().is_some_and(|b| b != me.branch);
    // Beside this thread, unless it names a branch of its own.
    let worktree = s
        .worktree
        .clone()
        .or_else(|| (!me.main).then(|| me.branch.clone()));
    let made = spawn::start_here(Launch {
        project: me.project.clone(),
        worktree,
        base: s.base,
        kind: s.kind,
        task: brief::task(me, !own, task, desk.cmd),
        model: s.model,
        effort: s.effort,
    })
    .await?;
    let word = |k: &str| made[k].as_str().unwrap_or_default().to_string();
    let (id, branch) = (word("id"), word("branch"));
    desk.store.add_link(&id, &me.id, depth, desk.at)?;
    let sent = desk
        .store
        .add(&me.id, &id, Kind::Task, task, None, desk.at)?;
    // It came as its first prompt.
    desk.store.mark_read(sent, desk.at)?;
    log(&me.id, &id, traffic::Kind::Spawn, task);
    // The app reads who started a thread from here (spawns.rs).
    let line = scope_guard::spawn_line(
        desk.at as u64 / 1000,
        &me.id,
        &me.project_id,
        &me.worktree_id,
        task,
    );
    let _ = scope_guard::append_line(&scope_guard::guard_dir().join(scope_guard::SPAWNS), &line);
    Ok((id, branch))
}

async fn act(ask: Ask) -> Result<String, String> {
    let me = std::env::var("NEBULA_AGENT_ID")
        .ok()
        .filter(|id| !id.trim().is_empty())
        .ok_or("This runs inside an Observatory thread: NEBULA_AGENT_ID isn't set.")?;
    if !super::on() {
        return Err(super::OFF.into());
    }
    let people = everyone().await?;
    let me = people
        .iter()
        .find(|p| p.id == me)
        .ok_or("nebula doesn't know this thread.")?;
    let store = Store::open(&super::dir())?;
    let (scopes, cmd) = (scopes(), super::command());
    let guard = |command: &str| guard(&scopes, &me.id, command);
    let desk = Desk {
        store: &store,
        people: &people,
        me,
        guard: &guard,
        known: scopes.agents.iter().any(|a| a.id == me.id),
        cmd: &cmd,
        at: super::now(),
    };
    match ask {
        Ask::Start {
            kind,
            worktree,
            base,
            model,
            effort,
            task,
        } => {
            let label = kind_label(&kind).to_string();
            let s = Start {
                kind,
                worktree,
                base,
                model,
                effort,
                task,
            };
            let (id, branch) = start(&desk, s).await?;
            Ok(format!("Started {label} on {branch}, id {id}. It reports back to you: carry on, or end your turn and its message wakes you. Don't poll."))
        }
        Ask::Send { to, body } => {
            let (n, to) = desk.send(Kind::Message, &to, &body)?;
            log(&me.id, &to.id, traffic::Kind::Send, &body);
            Ok(format!("Sent {n} to {}.", to.label()))
        }
        Ask::Question { to, body, wait } => {
            let (n, to) = desk.send(Kind::Question, &to, &body)?;
            log(&me.id, &to.id, traffic::Kind::Ask, &body);
            let Some(secs) = wait else {
                return Ok(format!(
                    "Asked {} (question {n}). End your turn if you need the answer to go on: it wakes you.",
                    to.label()
                ));
            };
            let until = Instant::now() + Duration::from_secs(secs);
            loop {
                if let Some(r) = store.reply_to(n)? {
                    store.mark_read(r.id, super::now())?;
                    return Ok(r.body);
                }
                if Instant::now() >= until {
                    return Ok(format!("No answer from {} yet. The question stands: end your turn, and the answer wakes you.", to.label()));
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        }
        Ask::Reply { id, body } => {
            let (_, to) = desk.reply(id, &body)?;
            log(&me.id, &to.id, traffic::Kind::Answer, &body);
            Ok(format!("Answered {}.", to.label()))
        }
        Ask::Check { wait } => {
            let until = Instant::now() + Duration::from_secs(wait.unwrap_or(0));
            loop {
                let mail = store.take(&me.id, super::now())?;
                if !mail.is_empty() {
                    return Ok(desk.printed(&mail));
                }
                if Instant::now() >= until {
                    return Ok("No mail.".into());
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        }
        Ask::Done { body } => {
            let to = desk.done(&body)?;
            log(&me.id, &to.id, traffic::Kind::Update, &body);
            Ok(format!("Told {}. End your turn now.", to.label()))
        }
        Ask::Brief => desk.brief(),
        Ask::List => desk.list(),
    }
}

/// `observatory team …`, with the words after `team`.
pub fn run(args: &[String]) -> i32 {
    let help = |a: &String| a == "-h" || a == "--help";
    if args.is_empty() || args.iter().take(2).any(help) {
        println!("{USAGE}");
        return 0;
    }
    let mut ask = match parse(args) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("observatory: {e}\n\n{USAGE}");
            return 2;
        }
    };
    if let Some(body) = ask.body().filter(|b| b.as_str() == "-") {
        body.clear();
        if let Err(e) = std::io::stdin().read_to_string(body) {
            eprintln!("observatory: couldn't read the text: {e}");
            return 1;
        }
    }
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(1)
        .enable_all()
        .build();
    match rt
        .map_err(|e| e.to_string())
        .and_then(|rt| rt.block_on(act(ask)))
    {
        Ok(said) => {
            println!("{said}");
            0
        }
        Err(e) => {
            eprintln!("observatory: {e}");
            1
        }
    }
}
