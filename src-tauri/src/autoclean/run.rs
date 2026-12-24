//! One look over a machine's worktrees, and the removal of one. Each look
//! takes at most one away, asking everything again as it goes: nebula stops a
//! worktree's threads before git gets to refuse, so git is asked first, once
//! the threads are archived and nothing writes there any more.

use super::named::{Tie, User};
use super::reply::open_question;
use super::rules::{self, Thread, Tree};
use super::store::{self, Gone, Hold, Kept, Pending, Removed, Script, Store};
use super::word::Word;
use crate::health::lease::Lease;
use std::path::Path;

/// Where the work landed: pull request numbers, or none for the default branch.
pub type Landed = Vec<u64>;

/// What a look needs of the machine: nebula, git, GitHub and the logs.
#[allow(async_fn_in_trait)]
pub trait Machine {
    /// Its worktrees, as nebula has them now.
    fn trees(&self) -> Vec<Tree>;
    /// What this machine itself holds: its own pins, leads, schedules, mail.
    fn holds(&self) -> Result<Vec<Hold>, String>;
    /// checks.rs `local`.
    async fn local(&self, tree: &Tree, head: Option<&str>) -> Result<String, String>;
    /// Where the commit landed, by GitHub, or why it isn't known to have.
    async fn landed(&self, tree: &Tree, head: &str) -> Result<Landed, String>;
    /// The project's threads elsewhere that something ties to a worktree made
    /// outside its own folder.
    async fn named_by(&self, tree: &Tree) -> Result<Vec<User>, String>;
    /// Why something running on a folder that goes with it keeps it, unless
    /// its own threads left it and nobody is connected; `stop` ends that.
    async fn leftover(&self, tree: &Tree, stop: bool) -> Result<(), String>;
    /// Whether words are typed in its terminal and not sent, or it can't be told.
    async fn typed(&self, thread: &Thread) -> bool;
    async fn last_word(&self, tree: &Tree, thread: &Thread) -> Result<Word, String>;
    async fn archive(&self, thread: &str) -> Result<(), String>;
    async fn unarchive(&self, thread: &str) -> Result<(), String>;
    /// The project's archive script; what went wrong with it, if anything.
    async fn script(&self, tree: &Tree, script: &Script) -> Option<String>;
    /// nebula's DeleteWorktree, without force.
    async fn remove(&self, tree: &Tree) -> Result<(), String>;
    async fn drop_branch(&self, tree: &Tree, head: &str) -> Result<(), String>;
    /// Stop what its threads left running.
    async fn sweep(&self, tree: &Tree);
    /// For one that stays though its work landed: stop what its threads left
    /// running and delete what they built there. The commit it was at, unless
    /// it isn't one of those or `done` is that commit.
    async fn tidy(&self, tree: &Tree, done: Option<&str>) -> Option<String>;
}

/// How long nothing goes on a machine new to this, for the desktop app to say
/// which threads you've pinned; from then on it goes by what it knows.
const FIRST_MS: i64 = 24 * 60 * 60_000;
/// How long until a removal that was refused is tried again.
const AGAIN_MS: i64 = 24 * 60 * 60_000;

/// Put back what a removal cut off halfway had archived, so it's judged from
/// the start; one that did go through is logged.
async fn put_back<M: Machine>(file: &Path, m: &M) -> Result<(), String> {
    let trees = m.trees();
    for p in store::read(file)?.pending {
        let there = trees.iter().find(|t| t.id == p.removed.worktree);
        let gone = there.is_none();
        for t in there.iter().flat_map(|t| &t.threads) {
            if t.archived && p.archived.contains(&t.id) {
                m.unarchive(&t.id).await?;
            }
        }
        store::change(file, |s| {
            s.pending.retain(|x| x != &p);
            if gone {
                s.logged(p.removed.clone());
            }
        })?;
    }
    Ok(())
}

/// What a thread there still wants, or is at.
async fn wants<M: Machine>(m: &M, tree: &Tree, landed: &Landed) -> Option<String> {
    for t in tree.open() {
        if let Some(why) = wanted(m, tree, t, landed).await {
            return Some(format!("{} {why}", t.name));
        }
    }
    None
}

async fn wanted<M: Machine>(m: &M, tree: &Tree, t: &Thread, landed: &Landed) -> Option<String> {
    let why = match m.last_word(tree, t).await {
        Ok(w) => open_question(&w, landed),
        Err(why) => Some(why),
    };
    match why {
        None if m.typed(t).await => Some("may have words typed in its terminal".into()),
        why => why,
    }
}

/// Why a thread elsewhere may come back to a worktree made outside the
/// project's own folder: something ties it there, and it isn't done itself.
async fn used_by<M: Machine>(
    m: &M,
    tree: &Tree,
    holds: &[Hold],
    landed: &Landed,
    now: i64,
) -> Result<Option<String>, String> {
    for User { home, thread, tie } in m.named_by(tree).await? {
        let (t, name) = (&thread, &thread.name);
        let hold = holds.iter().find(|h| h.agent.as_deref() == Some(&t.id));
        let at = if tie == Tie::Agent {
            return Ok(Some(format!(
                "an agent {name} started wrote of this folder less than 30 minutes ago"
            )));
        } else if let Some(at) = rules::unfinished(t) {
            format!("{name} {at}")
        } else if now - t.changed_at < rules::REST_MS {
            format!("{name} finished less than 30 minutes ago")
        } else if let Some(h) = hold {
            rules::held(&h.why, name)
        } else if let Some(why) = wanted(m, &home, t, landed).await {
            format!("{name} {why}")
        } else {
            continue;
        };
        let to = match tie {
            Tie::Inside => "it works in this folder",
            Tie::Unread => "its conversation can't be read, so it may be using this folder",
            _ => "its conversation has this folder in it",
        };
        return Ok(Some(format!("{at}, and {to}")));
    }
    Ok(None)
}

/// The commit there and where it landed, or why the worktree stays.
async fn judge<M: Machine>(
    m: &M,
    tree: &Tree,
    s: &Store,
    now: i64,
) -> Result<(String, Landed), String> {
    let holds = rules::holds(&s.notes, &m.holds()?, now);
    if let Some(why) = rules::stays(tree, &holds, now) {
        return Err(why);
    }
    let head = m.local(tree, None).await?;
    let before = |r: &&store::Refused| r.worktree == tree.id && r.head == head;
    if let Some(r) = s.refused.iter().find(before) {
        if now - r.at < AGAIN_MS {
            return Err(format!("it couldn't be removed: {}", r.why));
        }
    }
    let landed = m.landed(tree, &head).await?;
    if tree.outside {
        if let Some(why) = used_by(m, tree, &holds, &landed, now).await? {
            return Err(why);
        }
    }
    match wants(m, tree, &landed).await {
        Some(why) => Err(why),
        None => m.leftover(tree, false).await.map(|()| (head, landed)),
    }
}

/// Everything still as it was judged, now its threads are archived.
async fn still<M: Machine>(
    file: &Path,
    m: &M,
    tree: &Tree,
    head: &str,
    now: i64,
) -> Result<(), String> {
    let s = store::read(file)?;
    if s.off {
        return Err("cleaning up was turned off".into());
    }
    let is = m
        .trees()
        .into_iter()
        .find(|t| t.id == tree.id)
        .ok_or("it's gone already")?;
    if is.threads.len() != tree.threads.len() || is.open().next().is_some() || is.terminal {
        return Err("someone is back in it".into());
    }
    // Its threads are archived by now, which rules::stays leaves out.
    let holds = rules::holds(&s.notes, &m.holds()?, now);
    let mut as_was = tree.clone();
    as_was.path = is.path;
    if let Some(why) = rules::stays(&as_was, &holds, now) {
        return Err(why);
    }
    m.local(tree, Some(head)).await.map(|_| ())
}

/// The rest of a worktree that stays though its work landed and its threads
/// are done, once for each commit.
async fn tidy<M: Machine>(file: &Path, m: &M, tree: &Tree, s: &Store) -> Result<(), String> {
    if tree.outside || wants(m, tree, &Vec::new()).await.is_some() {
        return Ok(());
    }
    let done = s.tidied.get(&tree.id).map(String::as_str);
    if let Some(head) = m.tidy(tree, done).await {
        store::change(file, |s| drop(s.tidied.insert(tree.id.clone(), head)))?;
    }
    Ok(())
}

/// Archive its threads and remove the worktree. An error leaves it where it
/// was, its threads back.
async fn clear<M: Machine>(
    file: &Path,
    m: &M,
    tree: &Tree,
    head: String,
    landed: &Landed,
    now: i64,
) -> Result<Removed, String> {
    // GitHub and the logs took a while: nothing may have moved meanwhile.
    let holds = rules::holds(&store::read(file)?.notes, &m.holds()?, now);
    if !m.trees().contains(tree) || rules::stays(tree, &holds, now).is_some() {
        return Err("something changed there just now".into());
    }
    let why = match landed.first() {
        Some(n) => format!("#{n} merged"),
        None => "everything in it is in main".into(),
    };
    let mut removed = Removed {
        at: now,
        worktree: tree.id.clone(),
        path: tree.path.clone(),
        branch: tree.branch.clone(),
        project: tree.project.clone(),
        head: head.clone(),
        why,
        threads: tree
            .threads
            .iter()
            .map(|t| Gone {
                id: t.id.clone(),
                name: t.name.clone(),
                kind: t.kind.clone(),
                session: t.session.clone(),
            })
            .collect(),
        note: None,
    };
    let pending = Pending {
        removed: removed.clone(),
        archived: tree.open().map(|t| t.id.clone()).collect(),
    };
    let script = store::change(file, |s| {
        s.pending.push(pending.clone());
        s.notes
            .iter()
            .flat_map(|n| &n.scripts)
            .find(|x| x.repo == tree.repo)
            .cloned()
    })?;
    let mut notes = Vec::new();
    // From here on the same thing would happen at every look.
    let mut last_step = false;
    let gone = async {
        for t in &pending.archived {
            m.archive(t).await?;
        }
        still(file, m, tree, &head, now).await?;
        if let Some(script) = &script {
            last_step = true;
            notes.extend(m.script(tree, script).await);
            still(file, m, tree, &head, now).await?;
        }
        if let Err(why) = m.leftover(tree, true).await {
            last_step = true;
            return Err(why);
        }
        still(file, m, tree, &head, now).await?;
        last_step = true;
        m.remove(tree).await
    }
    .await;
    if let Err(why) = gone {
        // Left pending when nebula can't be told: the next look does it.
        for t in &pending.archived {
            m.unarchive(t).await?;
        }
        store::change(file, |s| {
            s.pending.retain(|p| p != &pending);
            s.refused.retain(|r| r.worktree != tree.id);
            if last_step {
                s.refused.push(store::Refused {
                    worktree: tree.id.clone(),
                    head,
                    why: why.clone(),
                    at: now,
                });
            }
        })?;
        return Err(why);
    }
    if tree.branch.is_empty() || tree.branch.starts_with("detached") {
        // On no branch: there's none to delete.
    } else if let Err(e) = m.drop_branch(tree, &head).await {
        notes.push(format!("the branch stayed: {e}"));
    }
    removed.note = (!notes.is_empty()).then(|| notes.join("; "));
    store::change(file, |s| {
        s.pending.retain(|p| p != &pending);
        s.logged(removed.clone());
    })?;
    m.sweep(tree).await;
    Ok(removed)
}

/// One look, if this process is the one to clean here. What it removed.
pub async fn tick<M: Machine>(
    file: &Path,
    lease: &mut Lease,
    m: &M,
    now: i64,
) -> Result<Option<Removed>, String> {
    if !lease.tick(now) {
        return Ok(None);
    }
    put_back(file, m).await?;
    let s = store::change(file, |s| {
        if s.since == 0 {
            s.since = now;
        }
        s.clone()
    })?;
    let mut kept = Vec::new();
    let mut removed = None;
    if !s.off {
        let heard = s.notes.iter().any(|n| n.desktop) || now - s.since >= FIRST_MS;
        for tree in m.trees().into_iter().filter(|t| !t.is_main) {
            let why = if removed.is_some() {
                // Its turn comes at the next look; what's known of it stands.
                match s.kept.iter().find(|k| k.worktree == tree.id) {
                    Some(k) => k.why.clone(),
                    None => continue,
                }
            } else if !heard {
                "its machine waits a day, once, to hear which threads you've pinned".into()
            } else {
                match judge(m, &tree, &s, now).await {
                    Err(why) => {
                        let holds = rules::holds(&s.notes, &m.holds()?, now);
                        if rules::stays(&tree, &holds, now).is_none() {
                            tidy(file, m, &tree, &s).await?;
                        }
                        why
                    }
                    Ok((head, landed)) => match clear(file, m, &tree, head, &landed, now).await {
                        Err(why) => why,
                        Ok(r) => {
                            removed = Some(r);
                            continue;
                        }
                    },
                }
            };
            kept.push(Kept {
                worktree: tree.id,
                path: tree.path,
                why,
            });
        }
    }
    store::change(file, |s| {
        s.refused
            .retain(|r| kept.iter().any(|k| k.worktree == r.worktree));
        s.tidied
            .retain(|id, _| kept.iter().any(|k| &k.worktree == id));
        s.kept = kept;
    })?;
    Ok(removed)
}
