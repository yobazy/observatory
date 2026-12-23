//! Keeps the lead rules running beside `observatory serve`: one process per
//! nebula daemon (the `leadhand` lease, health/lease.rs, so of two serves
//! only one has it), started again when it ends or falls silent, and ended
//! once the switch is off and what it had begun is done. It ends by itself
//! when this process does: its standard input closes.

use super::store::{self, Beat, Going};
use super::{dir, key, now};
use crate::daemon::{DaemonState, Sink};
use crate::health::lease::{Lease, Role};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::mpsc;

/// The rules, or nothing in a build made without them (build.rs).
const RULES: &str = include_str!(concat!(env!("OUT_DIR"), "/leads.mjs"));
const TICK: Duration = Duration::from_secs(5);
/// They ask for what the apps said every two seconds: silent this long,
/// they're stuck.
const SILENT_MS: i64 = 60_000;
/// Between tries, when they end by themselves: doubled each time, to this.
const MOST_WAIT_MS: i64 = 5 * 60_000;
/// The oldest Node they run on.
const NODE: u32 = 20;

/// What the rules may not ask for: your own settings are yours to change.
const NOT_THEIRS: &[&str] = &["write_desktop_prefs", "write_setting", "lead_hand_set"];

/// What the process has said, for the loop below.
#[derive(Default)]
struct Heard {
    at: i64,
    beat: Option<(i64, Beat)>,
}

struct Lines(std::sync::mpsc::Sender<String>);

impl Sink for Lines {
    fn emit(&self, event: &str, payload: Value) {
        let _ = self
            .0
            .send(json!({ "event": event, "payload": payload }).to_string());
    }
}

struct Running {
    child: Child,
    started: i64,
    heard: Arc<Mutex<Heard>>,
}

/// Let go of, it ends, and its connection to nebula closes as it does (`talk`).
impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// `node` on your PATH, if it's new enough; else why the rules can't run.
pub(crate) fn node(path: &str) -> Result<PathBuf, String> {
    let found = std::env::split_paths(path)
        .map(|d| d.join("node"))
        .find(|p| p.is_file())
        .ok_or("Node.js isn't installed there")?;
    let out = Command::new(&found)
        .arg("--version")
        .output()
        .map_err(|e| format!("Node.js doesn't start there: {e}"))?;
    let said = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let major = said
        .trim_start_matches('v')
        .split('.')
        .next()
        .and_then(|n| n.parse::<u32>().ok());
    match major {
        Some(n) if n >= NODE => Ok(found),
        _ => Err(format!(
            "it needs Node.js {NODE} or later, and has {said} there"
        )),
    }
}

/// Where the rules and what they keep are: beside the leads' records.
fn put_rules(dir: &Path, key: &str, rules: &str) -> Result<(PathBuf, PathBuf), String> {
    let home = dir.join(format!("leads-{key}"));
    let file = home.join("rules.mjs");
    std::fs::create_dir_all(&home)
        .and_then(|()| std::fs::write(&file, rules))
        .map_err(|e| format!("its rules couldn't be written there: {e}"))?;
    // Not `.json`: that's a lead's record.
    Ok((file, home.join("rules.storage")))
}

fn start(dir: &Path, key: &str, rules: &str, path: &str) -> Result<Running, String> {
    if rules.is_empty() {
        return Err("this build of its server came without them".into());
    }
    let node = node(path)?;
    let (file, storage) = put_rules(dir, key, rules)?;
    let mut child = Command::new(node)
        .arg(&file)
        .arg(&storage)
        .current_dir(dir)
        .env("PATH", path)
        // One of nebula's own threads may have started this serve.
        .env_remove("NEBULA_AGENT_ID")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .map_err(|e| format!("Node.js doesn't start there: {e}"))?;
    let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
        let _ = child.kill();
        return Err("Node.js doesn't listen there".into());
    };
    let (out, outs) = std::sync::mpsc::channel::<String>();
    std::thread::spawn(move || {
        for line in outs {
            if writeln!(stdin, "{line}").is_err() {
                break;
            }
        }
    });
    let (tx, asked) = mpsc::unbounded_channel::<String>();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    let started = now();
    let heard = Arc::new(Mutex::new(Heard {
        at: started,
        beat: None,
    }));
    tokio::spawn(talk(asked, out, heard.clone()));
    Ok(Running {
        child,
        started,
        heard,
    })
}

/// Answer what the rules ask, each on its own, until they end.
async fn talk(
    mut asked: mpsc::UnboundedReceiver<String>,
    out: std::sync::mpsc::Sender<String>,
    heard: Arc<Mutex<Heard>>,
) {
    let session = Arc::new(crate::serve::Session {
        daemon: DaemonState::default(),
        sink: Arc::new(Lines(out.clone())),
        n8n: crate::n8n::global(),
    });
    while let Some(line) = asked.recv().await {
        let Ok(req) = serde_json::from_str::<Value>(&line) else {
            eprintln!("observatory serve: the leads' rules said {line}");
            continue;
        };
        if let Ok(mut h) = heard.lock() {
            h.at = now();
        }
        let (session, out, heard) = (session.clone(), out.clone(), heard.clone());
        tokio::spawn(async move {
            let id = req["id"].clone();
            let cmd = req["cmd"].as_str().unwrap_or_default();
            let said = match own(cmd, &req["args"], &heard) {
                Some(r) => r.map_err(Value::String),
                None => crate::serve::call(cmd, &req["args"], &session).await,
            };
            let _ = out.send(
                match said {
                    Ok(ok) => json!({ "id": id, "ok": ok }),
                    Err(err) => json!({ "id": id, "err": err }),
                }
                .to_string(),
            );
        });
    }
    session.daemon.close().await;
}

/// The two things only the rules ask, and those they may not.
fn own(cmd: &str, args: &Value, heard: &Mutex<Heard>) -> Option<Result<Value, String>> {
    if NOT_THEIRS.contains(&cmd) {
        return Some(Err(format!("{cmd} is for your apps")));
    }
    match cmd {
        "lead_hand_notes" => Some(store::read(&store::path(&dir(), &key())).and_then(|s| {
            Ok(json!({
                "on": !s.off,
                "name": crate::serve::machines::here(),
                "notes": s.notes,
                "holds": crate::autoclean::held_now()?,
            }))
        })),
        "lead_hand_beat" => Some(
            serde_json::from_value::<Beat>(args["beat"].clone())
                .map_err(|e| e.to_string())
                .map(|beat| {
                    if let Ok(mut h) = heard.lock() {
                        h.beat = Some((now(), beat));
                    }
                    Value::Null
                }),
        ),
        _ => None,
    }
}

/// Whether to end the rules: switched off, with nothing left to type or start.
fn finished(off: bool, beat: Option<&Beat>) -> bool {
    off && beat.is_none_or(|b| b.leads.is_empty() && b.left == 0)
}

/// How long to wait before the next start, after `failed` in a row.
fn wait_ms(failed: u32) -> i64 {
    (TICK.as_millis() as i64)
        .saturating_mul(1 << failed.min(10))
        .min(MOST_WAIT_MS)
}

struct Keeper {
    dir: PathBuf,
    key: String,
    rules: String,
    path: String,
    lease: Lease,
    running: Option<Running>,
    failed: u32,
    /// Not before this.
    next: i64,
    going: Going,
}

impl Keeper {
    fn new(dir: PathBuf, key: String, rules: &str, path: &str) -> Keeper {
        Keeper {
            lease: Lease::named(&dir, "leadhand", &key, Role::Serve),
            going: store::going(&dir, &key),
            dir,
            key,
            rules: rules.into(),
            path: path.into(),
            running: None,
            failed: 0,
            next: 0,
        }
    }

    fn ended(&mut self, now: i64, why: String) {
        if let Some(r) = self.running.take() {
            // One that ran a good while starts over at once.
            if now - r.started > MOST_WAIT_MS {
                self.failed = 0;
            }
        }
        self.next = now + wait_ms(self.failed);
        self.failed += 1;
        eprintln!("observatory serve: can't act for the leads here: {why}");
        self.going.why = Some(why);
    }

    fn tick(&mut self, now: i64) {
        if !self.lease.tick(now) {
            // Another serve here has them.
            self.running = None;
            return;
        }
        let off = match store::read(&store::path(&self.dir, &self.key)) {
            Ok(s) => s.off,
            Err(e) => {
                self.going.why = Some(e);
                true
            }
        };
        // The clock was put back: no wait is that long.
        self.next = self.next.min(now + MOST_WAIT_MS);
        let mut silent = None;
        let mut beat = None;
        if let Some(r) = &mut self.running {
            let h = r.heard.lock().map(|h| (h.at, h.beat.clone()));
            if let Ok((at, b)) = h {
                if (now - at).abs() > SILENT_MS {
                    silent = Some("they stopped answering".to_string());
                }
                beat = b;
            }
            if let Ok(Some(status)) = r.child.try_wait() {
                silent = Some(format!("they ended ({status})"));
            }
        }
        if let Some(why) = silent {
            self.ended(now, format!("{why}, and start again shortly"));
        } else if self.running.is_some() {
            if let Some((at, b)) = beat {
                if finished(off, Some(&b)) {
                    self.running = None;
                }
                self.going.seen = Some(at);
                self.going.beat = b;
                // Alive, but it only says so while it has nebula's threads.
                self.going.why = ((now - at).abs() >= store::FRESH_MS)
                    .then(|| "it can't reach nebula there".into());
            }
            // Asking for things, but it never got as far as nebula's threads.
            else if self
                .running
                .as_ref()
                .is_some_and(|r| (now - r.started).abs() >= store::FRESH_MS)
            {
                self.going.why = Some("it can't reach nebula there".into());
            }
        } else if !off && now >= self.next {
            match start(&self.dir, &self.key, &self.rules, &self.path) {
                Ok(r) => {
                    self.going = Going {
                        since: Some(r.started),
                        why: Some("it's just starting".into()),
                        beat: Beat::default(),
                        ..self.going.clone()
                    };
                    self.running = Some(r);
                }
                Err(e) => self.ended(now, e),
            }
        }
        self.going.at = now;
        store::set_going(&self.dir, &self.key, &self.going);
    }
}

/// For as long as the serve runs.
pub async fn run() {
    let path = tokio::task::spawn_blocking(crate::router::login_path)
        .await
        .unwrap_or_default();
    let mut keeper = Keeper::new(dir(), key(), RULES, path);
    let _ = std::fs::create_dir_all(&keeper.dir);
    let mut every = tokio::time::interval(TICK);
    every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        every.tick().await;
        keeper.tick(now());
    }
}

#[cfg(test)]
#[path = "host_tests.rs"]
mod host_tests;
