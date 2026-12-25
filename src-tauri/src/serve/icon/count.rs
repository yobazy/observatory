//! This machine's part of the number: the app's own rule
//! (src/nebula/iconCount.ts, bundled into this binary), run in Node for each
//! count. It's asked which threads' replies it needs, those are read here,
//! and it answers with the number. Nothing runs while nothing has moved.

use crate::transcript::{thread_transcript, TranscriptState};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::time::Duration;
use tokio::sync::mpsc;

/// The rule, or nothing in a build made without it (build.rs).
const RULE: &str = include_str!(concat!(env!("OUT_DIR"), "/icon.mjs"));
/// An alert waits for its number no longer than this.
const LONGEST: Duration = Duration::from_secs(5);
/// Between tries when it can't be run.
const RETRY_MS: i64 = 60_000;

#[derive(Clone, Debug, PartialEq, Deserialize)]
struct Read {
    id: String,
    session: String,
    kind: String,
    /// More of this one than of the rest: a lead's desk (iconCount.ts).
    #[serde(default)]
    last: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
struct Reads {
    read: Vec<Read>,
    last: u64,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Counted {
    pub n: usize,
    /// Threads whose news went to the thread that started them (toParent.ts).
    #[serde(default)]
    pub given: HashSet<String>,
    until: Option<i64>,
}

/// The last count, and what it was worked out from.
struct Last {
    world: Value,
    reads: Reads,
    talk: Value,
    counted: Counted,
}

pub struct Counter {
    dir: PathBuf,
    rule: String,
    /// The PATH Node is looked for on; none asks the login shell.
    path: Option<String>,
    /// Node, and the rule's file written beside what the serve keeps.
    ready: Option<(PathBuf, PathBuf)>,
    transcripts: &'static TranscriptState,
    last: Option<Last>,
    retry: i64,
    said: String,
}

impl Counter {
    pub fn new(dir: &Path, transcripts: &'static TranscriptState) -> Counter {
        Counter::with(dir, transcripts, RULE, None)
    }

    pub fn with(
        dir: &Path,
        transcripts: &'static TranscriptState,
        rule: &str,
        path: Option<String>,
    ) -> Counter {
        Counter {
            dir: dir.to_path_buf(),
            rule: rule.into(),
            path,
            ready: None,
            transcripts,
            last: None,
            retry: 0,
            said: String::new(),
        }
    }

    /// The count of `world` (iconCount.ts, IconWorld, without its `now`);
    /// none when it can't be worked out, which the log says once.
    pub async fn count(&mut self, world: Value, now: i64) -> Option<Counted> {
        if let Some(last) = &self.last {
            let still = last.world == world && last.counted.until.is_none_or(|u| now < u);
            // A reply can land without its thread's status moving.
            if still && self.talk(&last.reads).await == last.talk {
                return Some(last.counted.clone());
            }
        }
        if now < self.retry {
            return None;
        }
        let got = tokio::time::timeout(LONGEST, self.run(world, now)).await;
        match got.unwrap_or_else(|_| Err("it took too long".into())) {
            Ok(last) => {
                let counted = last.counted.clone();
                self.last = Some(last);
                self.said.clear();
                Some(counted)
            }
            Err(e) => {
                self.last = None;
                self.retry = now + RETRY_MS;
                if self.said != e {
                    eprintln!("observatory serve: the phone's icon counts prompts only: {e}");
                    self.said = e;
                }
                None
            }
        }
    }

    async fn ready(&mut self) -> Result<(PathBuf, PathBuf), String> {
        if let Some(r) = &self.ready {
            return Ok(r.clone());
        }
        if self.rule.is_empty() {
            return Err("this build came without the rule".into());
        }
        let (path, dir, rule) = (self.path.clone(), self.dir.clone(), self.rule.clone());
        let r = tokio::task::spawn_blocking(move || {
            let path = path.unwrap_or_else(|| crate::router::login_path().into());
            let node = crate::lead_hand::node(&path)?;
            let file = dir.join("icon-rule.mjs");
            std::fs::create_dir_all(&dir)
                .and_then(|()| std::fs::write(&file, rule))
                .map_err(|e| format!("the rule couldn't be written: {e}"))?;
            Ok::<_, String>((node, file))
        })
        .await
        .map_err(|e| e.to_string())??;
        self.ready = Some(r.clone());
        Ok(r)
    }

    async fn run(&mut self, world: Value, now: i64) -> Result<Last, String> {
        let (node, file) = self.ready().await?;
        let mut rule = Rule::start(&node, &file).inspect_err(|_| self.ready = None)?;
        let mut asked = world.clone();
        asked["now"] = json!(now);
        let reads: Reads = rule.ask(&asked).await?;
        let talk = self.talk(&reads).await;
        let counted: Counted = rule.ask(&talk).await?;
        Ok(Last {
            world,
            reads,
            talk,
            counted,
        })
    }

    /// The newest messages of each of `reads`; null for one that can't be read.
    async fn talk(&self, reads: &Reads) -> Value {
        let mut talk = Map::new();
        for r in &reads.read {
            let got = thread_transcript(
                r.session.clone(),
                None,
                Some(r.kind.clone()),
                Some(r.last.unwrap_or(reads.last)),
                Some(true),
                self.transcripts,
            )
            .await;
            let entries = got
                .ok()
                .flatten()
                .and_then(|t| serde_json::to_value(t).ok())
                .map(|mut t| t["entries"].take());
            talk.insert(r.id.clone(), entries.unwrap_or(Value::Null));
        }
        Value::Object(talk)
    }
}

/// The rule, running for one count.
struct Rule {
    child: Child,
    stdin: ChildStdin,
    said: mpsc::UnboundedReceiver<String>,
}

impl Drop for Rule {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Rule {
    fn start(node: &Path, file: &Path) -> Result<Rule, String> {
        let mut child = Command::new(node)
            .arg(file)
            .env_remove("NEBULA_AGENT_ID")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .map_err(|e| format!("Node.js doesn't start: {e}"))?;
        let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
            let _ = child.kill();
            return Err("Node.js doesn't listen".into());
        };
        let (tx, said) = mpsc::unbounded_channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        Ok(Rule { child, stdin, said })
    }

    /// One line in, one line out. It reads a line whole before it answers, so
    /// a long one never waits on its own answer.
    async fn ask<T: for<'de> Deserialize<'de>>(&mut self, line: &Value) -> Result<T, String> {
        writeln!(self.stdin, "{line}").map_err(|e| format!("the rule ended: {e}"))?;
        let said = self.said.recv().await.ok_or("the rule ended")?;
        serde_json::from_str(&said).map_err(|e| format!("the rule said {said}: {e}"))
    }
}
