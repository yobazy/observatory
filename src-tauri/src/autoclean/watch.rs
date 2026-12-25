//! The watcher: a daemon connection of its own, as the scheduler's
//! (schedules/watch.rs), and once a minute, while this process holds the
//! machine's `autoclean` lease, one look over its worktrees (run.rs).

use super::named::{tie, Folder, User};
use super::rules::{Thread, Tree, REST_MS};
use super::run::{tick, Machine};
use super::store::{Hold, Script};
use super::word::{last_word, Word};
use super::world::{now, trees_of, Acks, Events, Reply, Tails, World};
use super::{checks, checks::At, dir, file, key, LEASE};
use crate::cleanup::Places;
use crate::daemon::{self, DaemonState};
use crate::gh::landed::{fate, Fate};
use crate::health::lease::{Lease, Role};
use crate::health::{
    rules::Screen,
    screen::{prompt_now, TAIL_BYTES},
};
use nebula_core::{AgentId, ClientRequest, SessionRef};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot};

const TICK: Duration = Duration::from_secs(60);
const RECONNECT: Duration = Duration::from_secs(5);
/// How long a "no" from git or GitHub is gone by before they're asked again.
/// git's "yes" is always asked for afresh; GitHub's stands as long, a merge
/// being for good.
const ASK_AGAIN: Duration = Duration::from_secs(10 * 60);
/// How long git may take over a big checkout.
const REMOVE: Duration = Duration::from_secs(180);

/// A log as it was when it was read.
type LogAt = (u64, Option<std::time::SystemTime>);
type Words = HashMap<PathBuf, (LogAt, Result<Word, String>)>;

/// What this machine's own prefs hold: a page it serves keeps its pins here.
pub(super) fn own_prefs(prefs: &Value) -> Vec<Hold> {
    let hold = |agent: &str, why: &str| Hold {
        agent: Some(agent.into()),
        why: why.into(),
        ..Hold::default()
    };
    let map = |k: &str| prefs.get(k).and_then(Value::as_object);
    let pins = map("pinnedTasks")
        .into_iter()
        .flat_map(|m| m.values())
        .filter_map(Value::as_array)
        .flatten()
        .filter_map(Value::as_str)
        .map(|a| hold(a, "pinned"));
    let own_flag = |a: &str| map("autoFollowUps").is_none_or(|m| !m.contains_key(a));
    let flags = map("followUps")
        .into_iter()
        .flat_map(|m| m.keys())
        .filter(|a| own_flag(a))
        .map(|a| hold(a, "flagged"));
    pins.chain(flags).collect()
}

/// The leads here: those the desktop app lists for the project guard, and,
/// on a machine without one, those with a record (lead_record.rs).
fn leads() -> Vec<String> {
    let roster = crate::serve::leads::lead_roster();
    let listed = roster["leads"].as_array().into_iter().flatten();
    let mut out: Vec<String> = listed
        .filter_map(|l| Some(l["id"].as_str()?.to_string()))
        .chain(crate::lead_record::led_here())
        .collect();
    out.sort();
    out.dedup();
    out
}

/// This machine, as run.rs acts on it.
struct Here {
    state: DaemonState,
    world: Arc<Mutex<World>>,
    acks: Acks,
    tails: Tails,
    req: AtomicU64,
    /// The last "no" on each worktree, by what was asked.
    refused: Mutex<HashMap<String, (Instant, String)>>,
    /// GitHub's last answer, by the commit.
    fates: Mutex<HashMap<String, (Instant, Fate)>>,
    /// When anything last changed in a worktree, as of when that was asked.
    touched: Mutex<HashMap<String, (Instant, i64)>>,
    /// What each log's thread last said, by the log's size and time.
    words: Mutex<Words>,
    /// Whether a thread, as it stood when it last changed, has a folder in its log.
    named: Mutex<HashMap<(String, i64, String), bool>>,
}

async fn off<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())
}

impl Here {
    async fn request(&self, variant: &str, mut body: Value, wait: Duration) -> Reply {
        let req_id = self.req.fetch_add(1, Ordering::Relaxed);
        body["req_id"] = json!(req_id);
        let (tx, rx) = oneshot::channel();
        let forget = || self.acks.lock().ok().and_then(|mut m| m.remove(&req_id));
        self.acks
            .lock()
            .map_err(|e| e.to_string())?
            .insert(req_id, tx);
        if let Err(e) = daemon::send_to(&self.state, json!({ variant: body })).await {
            forget();
            return Err(e);
        }
        match tokio::time::timeout(wait, rx).await {
            Ok(Ok(r)) => r,
            _ => {
                forget();
                Err("nebula didn't answer in time".into())
            }
        }
    }

    /// `ask`'s answer, or its last "no" while that's fresh.
    async fn unless_refused<T>(
        &self,
        what: String,
        ask: impl std::future::Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let last = self.refused.lock().ok().and_then(|m| m.get(&what).cloned());
        if let Some((_, why)) = last.filter(|(at, _)| at.elapsed() < ASK_AGAIN) {
            return Err(why);
        }
        let got = ask.await;
        if let Ok(mut m) = self.refused.lock() {
            m.retain(|_, (at, _)| at.elapsed() < ASK_AGAIN);
            if let Err(why) = &got {
                m.insert(what, (Instant::now(), why.clone()));
            }
        }
        got
    }

    /// What its threads left running, once it's gone or about to be.
    fn gone(&self, tree: &Tree) -> crate::load::sweep::Sweep {
        let others = self.trees().into_iter().filter(|t| t.id != tree.id);
        crate::load::sweep::Sweep {
            worktree: PathBuf::from(&tree.path),
            repo: PathBuf::from(&tree.repo),
            roots: Vec::new(),
            head: None,
            agents: tree.threads.iter().map(|t| t.id.clone()).collect(),
            others: others.map(|t| PathBuf::from(t.path)).collect(),
            gone: true,
        }
    }

    /// The session a thread is in: nebula's word, or for Codex the one noted
    /// for sure (codex_find.rs).
    async fn session(&self, tree: &Tree, t: &Thread) -> Option<String> {
        if t.kind != "codex" {
            return t.session.clone();
        }
        let taken = self.world.lock().ok().map(|w| {
            let others = w.agents.values().filter(|a| a.id.0 != t.id);
            others.filter_map(|a| a.session_id.clone()).collect()
        })?;
        let (cwd, id) = (tree.path.clone(), t.id.clone());
        let _ = crate::codex_find::codex_session_for(
            cwd,
            t.created_at,
            taken,
            Some(id),
            t.session.clone(),
        )
        .await;
        let config = crate::permission_hooks::config_path().ok()?;
        crate::codex_launch::noted(&crate::codex_launch::found_dir(&config), &t.id)
    }
}

impl Here {
    /// Whether the thread's log has the folder (named.rs), or for a lead, the
    /// log of an agent of its at work; None when that can't be read.
    async fn names(
        &self,
        home: &Tree,
        t: &Thread,
        tree: &Tree,
        folder: &Folder,
        lead: bool,
    ) -> Result<Option<bool>, String> {
        use crate::thread_edits::{log_names, subagent_names};
        // Its log says no more once it has rested.
        let what = (t.id.clone(), t.changed_at, tree.path.clone());
        let rested = !lead && t.status == "finished" && now() - t.changed_at >= REST_MS;
        let known = self.named.lock().ok().and_then(|m| m.get(&what).copied());
        if let Some(n) = known.filter(|_| rested) {
            return Ok(Some(n));
        }
        let Some(session) = self.session(home, t).await else {
            return Ok(None);
        };
        let (kind, folder) = (t.kind.clone(), folder.clone());
        let within = Duration::from_millis(REST_MS as u64);
        let names = off(move || {
            let has = |line: &str| folder.in_line(line);
            match lead {
                true => subagent_names(&session, &kind, has, within),
                false => log_names(&session, &kind, has),
            }
        })
        .await?;
        if let (Some(n), Ok(mut m)) = (names, self.named.lock()) {
            m.retain(|(id, at, _), _| *id != t.id || *at == t.changed_at);
            m.insert(what, n);
        }
        Ok(names)
    }
}

impl Machine for Here {
    fn trees(&self) -> Vec<Tree> {
        self.world.lock().map(|w| trees_of(&w)).unwrap_or_default()
    }

    fn holds(&self) -> Result<Vec<Hold>, String> {
        let mut out = own_prefs(&crate::settings::read_desktop_prefs());
        let agent = |id: &str, why: &str| Hold {
            agent: Some(id.into()),
            why: why.into(),
            ..Hold::default()
        };
        out.extend(leads().iter().map(|id| agent(id, "lead")));
        out.extend(crate::team::unread_for()?.iter().map(|a| agent(a, "mail")));
        // A message from the phone is on its way to it (serve/held.rs).
        let coming = crate::serve::held::waiting_for();
        out.extend(coming.iter().map(|a| agent(a, "message")));
        let tasks = crate::schedules::schedules_list().tasks;
        out.extend(tasks.into_iter().filter_map(|t| {
            Some(Hold {
                worktree: Some(t.worktree?),
                why: "schedule".into(),
                ..Hold::default()
            })
        }));
        Ok(out)
    }

    async fn local(&self, tree: &Tree, head: Option<&str>) -> Result<At, String> {
        let (path, repo) = (PathBuf::from(&tree.path), PathBuf::from(&tree.repo));
        let expect = head.map(String::from);
        let ask = async {
            off(move || checks::local(&path, &repo, &Places::here(), expect.as_deref())).await?
        };
        match head {
            Some(_) => ask.await,
            None => self.unless_refused(format!("git {}", tree.id), ask).await,
        }
    }

    async fn touched(&self, tree: &Tree, now: bool) -> Result<i64, String> {
        let known = self
            .touched
            .lock()
            .ok()
            .and_then(|m| m.get(&tree.id).copied());
        if let Some((_, at)) = known.filter(|(asked, _)| !now && asked.elapsed() < ASK_AGAIN) {
            return Ok(at);
        }
        let path = PathBuf::from(&tree.path);
        let at = off(move || checks::touched(&path, now)).await??;
        if let Ok(mut m) = self.touched.lock() {
            m.retain(|_, (asked, _)| asked.elapsed() < ASK_AGAIN);
            m.insert(tree.id.clone(), (Instant::now(), at));
        }
        Ok(at)
    }

    async fn fate(&self, tree: &Tree, head: &str, now: bool) -> Result<Fate, String> {
        let (path, at) = (PathBuf::from(&tree.path), head.to_string());
        let what = format!("github {} {head}", tree.id);
        let known = self.fates.lock().ok().and_then(|m| m.get(&what).cloned());
        if let Some((_, was)) = known.filter(|(at, _)| !now && at.elapsed() < ASK_AGAIN) {
            return Ok(was);
        }
        let ask = async { off(move || fate(&path, &at)).await? };
        let got = self.unless_refused(what.clone(), ask).await?;
        if let Ok(mut m) = self.fates.lock() {
            m.retain(|_, (at, _)| at.elapsed() < ASK_AGAIN);
            m.insert(what, (Instant::now(), got.clone()));
        }
        Ok(got)
    }

    /// A lead writes of worktrees it doesn't work in, and is hardly ever done:
    /// only an agent it started, still writing its own log, counts.
    async fn named_by(&self, tree: &Tree) -> Result<Vec<User>, String> {
        let leads = off(leads).await?;
        let (path, repo) = (PathBuf::from(&tree.path), PathBuf::from(&tree.repo));
        let folder = off(move || Folder::new(&path, &repo, &crate::scope_guard::home())).await?;
        let mut out = Vec::new();
        for home in self.trees() {
            if home.repo != tree.repo || home.id == tree.id {
                continue;
            }
            for t in home.open().filter(|t| t.status != "fresh") {
                let lead = leads.contains(&t.id);
                let names = self.names(&home, t, tree, &folder, lead).await?;
                if let Some(tie) = tie(&home, t, &tree.path, names, lead, now()) {
                    let (home, thread) = (home.clone(), t.clone());
                    out.push(User { home, thread, tie });
                }
            }
        }
        Ok(out)
    }

    async fn typed(&self, t: &Thread) -> bool {
        let alive = |w: &World| w.agents.get(&t.id).is_some_and(|a| a.alive);
        // Asleep, there's no terminal to have anything in.
        if !self.world.lock().is_ok_and(|w| alive(&w)) {
            return false;
        }
        let req_id = self.req.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        if let Ok(mut m) = self.tails.lock() {
            m.insert(req_id, tx);
        }
        let session = SessionRef::Agent(AgentId(t.id.clone()));
        let ask = ClientRequest::TailOutput {
            req_id,
            session,
            max_bytes: TAIL_BYTES,
            after_seq: None,
        };
        let sent = match serde_json::to_value(ask) {
            Ok(v) => daemon::send_to(&self.state, v).await.is_ok(),
            Err(_) => false,
        };
        let got = match sent {
            true => tokio::time::timeout(Duration::from_secs(5), rx).await.ok(),
            false => None,
        };
        if let Ok(mut m) = self.tails.lock() {
            m.remove(&req_id);
        }
        let screen = got.and_then(Result::ok).flatten().map(|t| prompt_now(&t));
        screen != Some(Screen::Idle)
    }

    async fn last_word(&self, tree: &Tree, t: &Thread) -> Result<Word, String> {
        if t.kind != "claude" && t.kind != "codex" {
            return Err(format!("runs on {}, whose replies can't be read", t.kind));
        }
        let session = self.session(tree, t).await;
        let session = session.ok_or("has no conversation that can be found")?;
        let kind = t.kind.clone();
        let log = crate::thread_edits::thread_log_path(session, Some(kind.clone()))
            .ok_or("has no conversation that can be found")?;
        let log = PathBuf::from(log);
        let at = std::fs::metadata(&log).map(|m| (m.len(), m.modified().ok()));
        let at = at.map_err(|e| format!("has a log that can't be read ({e})"))?;
        let known = self.words.lock().ok().and_then(|m| m.get(&log).cloned());
        if let Some((_, said)) = known.filter(|(was, _)| *was == at) {
            return said;
        }
        let from = log.clone();
        let said = off(move || last_word(&from, kind == "codex")).await?;
        if let Ok(mut m) = self.words.lock() {
            m.retain(|p, _| p.exists());
            m.insert(log, (at, said.clone()));
        }
        said
    }

    async fn archive(&self, thread: &str) -> Result<(), String> {
        self.request("ArchiveAgent", json!({ "id": thread }), REMOVE)
            .await
    }

    async fn unarchive(&self, thread: &str) -> Result<(), String> {
        self.request("UnarchiveAgent", json!({ "id": thread }), REMOVE)
            .await
    }

    async fn script(&self, tree: &Tree, s: &Script) -> Option<String> {
        let name = Path::new(&tree.path).file_name()?.to_string_lossy().into();
        let run = crate::workspace_hooks::workspace_hook(
            "archive".into(),
            tree.repo.clone(),
            tree.path.clone(),
            name,
            s.command.clone(),
            s.orca,
        );
        match run.await {
            Ok(Some(r)) if !r.ok => Some(format!(
                "its archive script failed, see {}",
                r.log.display()
            )),
            Err(e) => Some(format!("its archive script didn't run: {e}")),
            _ => None,
        }
    }

    async fn remove(&self, tree: &Tree) -> Result<(), String> {
        let body = json!({ "id": tree.id, "force": false });
        self.request("DeleteWorktree", body, REMOVE).await
    }

    async fn drop_branch(&self, tree: &Tree, head: &str) -> Result<(), String> {
        let (repo, branch) = (PathBuf::from(&tree.repo), tree.branch.clone());
        let head = head.to_string();
        off(move || checks::drop_branch(&repo, &branch, &head)).await?
    }

    async fn leftover(&self, tree: &Tree, stop: bool) -> Result<(), String> {
        use crate::{load::leftover::leftover, load::sweep::daemon_pid, rebuildable};
        let ask = self.gone(tree);
        let limit = stop.then_some(Duration::from_secs(3));
        off(move || {
            let folders = rebuildable::folders(&ask.worktree, &rebuildable::named(&ask.repo));
            match leftover(&ask, &folders, daemon_pid(), limit)? {
                n if n > 0 && stop => println!(
                    "autoclean: stopped {n} its threads left running in {}",
                    ask.worktree.display()
                ),
                _ => {}
            }
            Ok(())
        })
        .await?
    }

    async fn sweep(&self, tree: &Tree) {
        use crate::load::sweep::{daemon_pid, sweep};
        let ask = self.gone(tree);
        let home = crate::scope_guard::home();
        let _ = off(move || sweep(&ask, &home, daemon_pid(), Duration::from_secs(3))).await;
    }

    async fn tidy(&self, tree: &Tree, done: Option<&str>) -> Option<String> {
        use crate::load::sweep::{daemon_pid, sweep, Sweep};
        let (path, repo) = (PathBuf::from(&tree.path), PathBuf::from(&tree.repo));
        let at = crate::git::git(&path, &["rev-parse", "HEAD"]).ok()?;
        let head = at.trim().to_string();
        if done == Some(head.as_str()) {
            return None;
        }
        self.fate(tree, &head, false).await.ok()?.landed.ok()?;
        let others = self.trees().into_iter().filter(|t| t.id != tree.id);
        let ask = Sweep {
            worktree: path,
            roots: crate::cleanup::own_folder(&repo).into_iter().collect(),
            repo,
            head: Some(head.clone()),
            agents: tree.threads.iter().map(|t| t.id.clone()).collect(),
            others: others.map(|t| PathBuf::from(t.path)).collect(),
            gone: false,
        };
        let home = crate::scope_guard::home();
        let wait = Duration::from_secs(3);
        let did = off(move || sweep(&ask, &home, daemon_pid(), wait)).await;
        if let Ok(s) = did.as_ref().map(|s| (s.stopped.len(), s.freed)) {
            if s != (0, 0) {
                println!(
                    "autoclean: {} stays; stopped {} and freed {} bytes",
                    tree.path, s.0, s.1
                );
            }
        }
        // One it couldn't do is tried again.
        did.is_ok_and(|s| s.kept.is_none()).then_some(head)
    }
}

/// Clean for as long as the process runs, reconnecting when the daemon goes.
pub async fn run(role: Role) {
    let mut lease = Lease::named(&dir(), LEASE, &key(), role);
    loop {
        let (gone_tx, mut gone) = mpsc::unbounded_channel();
        let world = Arc::new(Mutex::new(World::default()));
        let acks: Acks = Arc::default();
        let tails: Tails = Arc::default();
        let sink = Arc::new(Events {
            world: world.clone(),
            acks: acks.clone(),
            tails: tails.clone(),
            gone: gone_tx,
        });
        let state = DaemonState::default();
        if daemon::open(sink, &state, false).await.is_ok() {
            let here = Here {
                state,
                world,
                acks,
                tails,
                req: AtomicU64::new(1 << 43),
                refused: Mutex::default(),
                fates: Mutex::default(),
                touched: Mutex::default(),
                words: Mutex::default(),
                named: Mutex::default(),
            };
            let mut every = tokio::time::interval(TICK);
            loop {
                tokio::select! {
                    _ = every.tick() => {
                        if !here.world.lock().is_ok_and(|w| w.heard) {
                            every.reset_after(Duration::from_secs(2));
                            continue;
                        }
                        match tick(&file(), &mut lease, &here, now()).await {
                            Ok(Some(r)) => println!(
                                "autoclean: removed {} ({}): {}",
                                r.path, r.why, r.note.as_deref().unwrap_or("its branch too")
                            ),
                            Ok(None) => {}
                            Err(e) => eprintln!("autoclean: {e}"),
                        }
                    }
                    _ = gone.recv() => break,
                }
            }
            here.state.close().await;
        }
        lease.release();
        tokio::time::sleep(RECONNECT).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_machines_own_pins_and_flags_are_held() {
        let prefs = json!({
            "pinnedTasks": { "w1": ["a1"] },
            "followUps": { "a2": 5, "a3": 6 },
            "autoFollowUps": { "a3": true },
        });
        let held: Vec<_> = own_prefs(&prefs)
            .into_iter()
            .map(|h| (h.agent.unwrap(), h.why))
            .collect();
        assert_eq!(
            held,
            [
                ("a1".to_string(), "pinned".to_string()),
                ("a2".to_string(), "flagged".to_string())
            ]
        );
    }
}
