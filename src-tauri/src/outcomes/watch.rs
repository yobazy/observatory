//! The watcher: nebula's threads every few seconds, and every ten minutes
//! each project's pull requests, while this process holds the machine's
//! `outcomes` lease. What it has counted so far is in one file per nebula
//! daemon, so another process, or this one started again, goes on from there.

use super::book::{Book, Ended, Seen, SeenThread};
use super::{
    github,
    sent::{command, Sends},
};
use crate::autoclean::world::{made_at, now, Events, World};
use crate::daemon::{self, DaemonState};
use crate::health::lease::{self, Lease, Role};
use crate::metrics;
use nebula_core::AgentRole;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::mpsc;

const LOOK: Duration = Duration::from_secs(5);
const RECONNECT: Duration = Duration::from_secs(5);
const ASK_MS: i64 = 10 * 60_000;
/// Merges are looked at for one that undid them this often.
const UNDONE_MS: i64 = 6 * 60 * 60_000;
const NAME: &str = "outcomes";

fn dir() -> PathBuf {
    crate::app_dirs::installed_config_dir().unwrap_or_else(|_| std::env::temp_dir())
}

fn read(file: &Path) -> Result<Book, String> {
    match std::fs::read(file) {
        Ok(text) => Ok(serde_json::from_slice(&text).unwrap_or_else(|e| {
            eprintln!(
                "outcomes: {} can't be made out ({e}); starting afresh",
                file.display()
            );
            Book::default()
        })),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Book::default()),
        Err(e) => Err(format!("Couldn't read {}: {e}", file.display())),
    }
}

fn write(file: &Path, book: &Book) -> Result<(), String> {
    let text = serde_json::to_vec(book).map_err(|e| e.to_string())?;
    let tmp = file.with_extension("json.tmp");
    std::fs::write(&tmp, text)
        .and_then(|()| std::fs::rename(&tmp, file))
        .map_err(|e| format!("Couldn't write {}: {e}", file.display()))
}

/// Whether anything is counted here, and the other machine it's sent to, as
/// metricsDesktop.ts has it: the one named, else the first; "" is none.
pub(crate) fn settings(prefs: &Value) -> (bool, Option<String>) {
    let on = prefs["keepMetrics"].as_bool() != Some(false);
    let peers = crate::spawn_on::forward::listed(prefs, &[]);
    let hub = match prefs["metricsTo"].as_str() {
        Some("") => None,
        Some(name) => peers.into_iter().find(|p| p.name == name),
        None => peers.into_iter().next(),
    };
    (on, hub.map(|p| p.url))
}

/// The checkouts of the projects nebula has here, for the weekly review.
static PROJECTS: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn know(world: &Mutex<World>) {
    if let (Ok(w), Ok(mut all)) = (world.lock(), PROJECTS.lock()) {
        let paths = w.projects.values().map(|p| &p.repo_path);
        *all = paths.map(|p| p.to_string_lossy().into_owned()).collect();
        all.sort();
    }
}

/// What was sent to threads for you, as far as there's a record of it.
pub fn sends() -> Sends {
    let key = lease::daemon_key(&nebula_core::paths::socket_path());
    Sends::read(&dir().join(format!("leads-{key}")))
}

pub fn projects() -> Vec<String> {
    PROJECTS.lock().map(|p| p.clone()).unwrap_or_default()
}

/// The worktrees and their threads, as the book reads them. `who` says which
/// messages are yours.
fn seen(w: &World, who: &Sends) -> Vec<Seen> {
    let mut out: BTreeMap<&str, Seen> = BTreeMap::new();
    for t in w.worktrees.values().filter(|t| !t.is_main) {
        if let Some(p) = w.projects.get(&t.project_id.0) {
            let one = Seen {
                id: t.id.0.clone(),
                branch: t.branch.clone(),
                repo: p.repo_path.to_string_lossy().into_owned(),
                threads: Vec::new(),
            };
            out.insert(&t.id.0, one);
        }
    }
    for a in w.agents.values() {
        let special = a.cloud_session_id.is_some() || a.role != AgentRole::Worker;
        let Some(s) = out.get_mut(a.worktree_id.0.as_str()).filter(|_| !special) else {
            continue;
        };
        let mut sent: Vec<(i64, &str)> = a
            .recent_prompts
            .iter()
            .map(|p| (p.submitted_at, p.text.as_str()))
            // Neither a message about its work nor a nudge.
            .filter(|m| !command(m.1))
            .collect();
        sent.sort_by_key(|m| m.0);
        let yours = who.yours(&a.id.0, &sent);
        s.threads.push(SeenThread {
            id: a.id.0.clone(),
            agent: a.kind.as_str().into(),
            // The one its log names, when health/ has read it: most threads
            // start on whatever their CLI is set to.
            model: crate::health::global()
                .context(&a.id.0)
                .and_then(|c| c.model)
                .or_else(|| a.model.clone()),
            effort: a.effort.clone(),
            status: a.status.as_str().into(),
            changed: a.status_changed_at,
            made: made_at(&a.id.0),
            sent: sent.iter().map(|m| m.0).zip(yours).collect(),
        });
    }
    out.into_values().collect()
}

fn note(ended: &[Ended], dir: &Path, now: i64) -> Result<(), String> {
    let rows: Result<Vec<Value>, _> = ended.iter().map(|e| serde_json::to_value(&e.row)).collect();
    metrics::tasks::keep(dir, &rows.map_err(|e| e.to_string())?, now).map(|_| ())
}

struct Watch {
    book: Book,
    /// As it was last written.
    kept: Book,
    file: PathBuf,
    leads: PathBuf,
    who: Sends,
    /// The latest message any thread was sent, as `who` was read for.
    latest: i64,
    /// When each project's pull requests were last asked for.
    asked: HashMap<String, i64>,
    undone_at: i64,
    sent_at: i64,
    /// The weekly review's fixes it was told are in, by pull request.
    told: HashSet<(String, u64)>,
    /// Those it couldn't be told of, and when that was last tried.
    untold: Vec<Value>,
    untold_at: i64,
}

impl Watch {
    fn new(dir: &Path, key: &str) -> Result<Watch, String> {
        let file = dir.join(format!("{NAME}-{key}.json"));
        let book = read(&file)?;
        Ok(Watch {
            kept: book.clone(),
            book,
            file,
            leads: dir.join(format!("leads-{key}")),
            who: Sends::default(),
            latest: 0,
            asked: HashMap::new(),
            undone_at: 0,
            sent_at: 0,
            told: HashSet::new(),
            untold: Vec::new(),
            untold_at: 0,
        })
    }

    fn save(&mut self) -> Result<(), String> {
        if self.book != self.kept {
            write(&self.file, &self.book)?;
            self.kept = self.book.clone();
        }
        Ok(())
    }

    fn look(&mut self, world: &Mutex<World>, now: i64) {
        let Ok(w) = world.lock() else { return };
        let sent = w.agents.values().flat_map(|a| &a.recent_prompts);
        let latest = sent.map(|p| p.submitted_at).max().unwrap_or(0);
        if latest > self.latest {
            self.who = Sends::read(&self.leads);
            self.latest = latest;
        }
        let seen = seen(&w, &self.who);
        drop(w);
        self.book.look(&seen, now);
    }

    /// The next project whose pull requests are due.
    fn due(&self, now: i64) -> Option<String> {
        let mut repos = self.book.repos();
        repos.retain(|r| self.asked.get(r).is_none_or(|at| now - at >= ASK_MS));
        repos.sort_by_key(|r| self.asked.get(r).copied());
        repos.into_iter().next()
    }

    /// Ask GitHub about one project, and note the tasks that ended. A project
    /// it can't be asked about is left for the next time.
    async fn ask(
        &mut self,
        repo: String,
        dir: &Path,
        hub: Option<String>,
        now: i64,
    ) -> Result<(), String> {
        self.asked.insert(repo.clone(), now);
        let path = PathBuf::from(&repo);
        let got = off(move || github::pulls(&path)).await??;
        self.fixed(&got.pulls);
        self.tell(hub.clone(), now).await;
        let here = metrics::here();
        let before = self.book.clone();
        let mut ended = self.book.pulls(&here, &repo, &got.name, &got.pulls, now);
        for e in &mut ended {
            if let Some(pull) = e.pull.clone() {
                let path = PathBuf::from(&e.repo);
                let checks = off(move || github::checks(&path, &pull)).await;
                e.row.checks = checks.and_then(|c| c).ok();
            }
        }
        // All or none: what couldn't be written ends again at the next ask.
        if let Err(e) = note(&ended, dir, now) {
            self.book = before;
            return Err(e);
        }
        ended
            .iter()
            .for_each(|e| self.book.ended(e, hub.is_some(), now));
        self.save()
    }

    /// Tell the weekly review, on the machine that holds the metrics, which of
    /// its fixes merged.
    fn fixed(&mut self, pulls: &[github::Pull]) {
        for p in pulls {
            let (Some(id), Some((at, true))) = (p.fixes.clone(), p.over) else {
                continue;
            };
            if self.told.insert((id.clone(), p.number)) {
                self.untold
                    .push(json!({ "do": "shipped", "id": id, "at": at, "pr": p.number }));
            }
        }
    }

    /// What it couldn't be told is tried again at the next.
    async fn tell(&mut self, hub: Option<String>, now: i64) {
        self.untold_at = now;
        for body in std::mem::take(&mut self.untold) {
            if let Err(e) = crate::week::metrics_week(Some(body.clone()), hub.clone()).await {
                eprintln!("outcomes: couldn't tell the weekly review: {e}");
                self.untold.push(body);
            }
        }
    }

    /// Whether a merge from the last two weeks was undone since.
    async fn undone(&mut self, dir: &Path, hub: bool, now: i64) -> Result<(), String> {
        self.undone_at = now;
        for m in self.book.merged.clone() {
            let (path, commit) = (PathBuf::from(&m.repo), m.commit.clone());
            let number = m.row.pr.unwrap_or(0);
            let ask = off(move || github::undone(&path, number, &commit)).await?;
            if !ask.unwrap_or(false) {
                continue;
            }
            let mut row = m.row.clone();
            row.undone = true;
            let v = serde_json::to_value(&row).map_err(|e| e.to_string())?;
            metrics::tasks::keep(dir, &[v], now)?;
            self.book.merged.retain(|x| x.row.id != row.id);
            if hub {
                self.book.unsent.push(row);
            }
        }
        self.save()
    }

    /// Send what the machine that counts hasn't taken.
    async fn send(&mut self, hub: &str, now: i64) -> Result<(), String> {
        self.sent_at = now;
        let rows = self.book.unsent.clone();
        let hub = hub.to_string();
        let body = json!({ "tasks": rows }).to_string();
        off(move || metrics::send_tasks(&hub, &body)).await??;
        self.book.unsent.drain(..rows.len());
        self.save()
    }

    async fn tick(&mut self, world: &Mutex<World>, now: i64) -> Result<(), String> {
        self.look(world, now);
        self.save()?;
        let (_, hub) = settings(&crate::settings::read_desktop_prefs());
        let dir = metrics::default_dir()?;
        if hub.is_none() {
            self.book.unsent.clear();
        }
        if !self.untold.is_empty() && now - self.untold_at >= ASK_MS {
            self.tell(hub.clone(), now).await;
        }
        if let Some(repo) = self.due(now) {
            return self.ask(repo, &dir, hub, now).await;
        }
        if now - self.undone_at >= UNDONE_MS {
            return self.undone(&dir, hub.is_some(), now).await;
        }
        match hub {
            Some(hub) if !self.book.unsent.is_empty() && now - self.sent_at >= ASK_MS => {
                self.send(&hub, now).await
            }
            _ => Ok(()),
        }
    }
}

async fn off<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())
}

/// Count for as long as the process runs, reconnecting when the daemon goes.
pub async fn run(role: Role) {
    let key = lease::daemon_key(&nebula_core::paths::socket_path());
    let dir = dir();
    let mut held = Lease::named(&dir, NAME, &key, role);
    loop {
        let (gone_tx, mut gone) = mpsc::unbounded_channel();
        let world = Arc::new(Mutex::new(World::default()));
        let sink = Arc::new(Events {
            world: world.clone(),
            acks: Arc::default(),
            tails: Arc::default(),
            gone: gone_tx,
        });
        let state = DaemonState::default();
        if daemon::open(sink, &state, false).await.is_ok() {
            let mut watch: Option<Watch> = None;
            let mut every = tokio::time::interval(LOOK);
            every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                tokio::select! {
                    _ = every.tick() => {
                        let heard = world.lock().is_ok_and(|w| w.heard);
                        let mine = held.tick(now());
                        if heard {
                            know(&world);
                        }
                        if !heard || !mine {
                            // Another process has it: its file is read afresh next time.
                            watch = None;
                            continue;
                        }
                        if !settings(&crate::settings::read_desktop_prefs()).0 {
                            watch = None;
                            // What was counted so far goes too.
                            let _ = std::fs::remove_file(dir.join(format!("{NAME}-{key}.json")));
                            continue;
                        }
                        if watch.is_none() {
                            watch = Watch::new(&dir, &key).map_err(|e| eprintln!("outcomes: {e}")).ok();
                        }
                        if let Some(w) = &mut watch {
                            if let Err(e) = w.tick(&world, now()).await {
                                eprintln!("outcomes: {e}");
                            }
                        }
                    }
                    _ = gone.recv() => break,
                }
            }
            state.close().await;
        }
        held.release();
        tokio::time::sleep(RECONNECT).await;
    }
}
