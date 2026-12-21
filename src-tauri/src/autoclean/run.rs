//! One look over a machine's worktrees, and the removal of one. Each look
//! takes at most one away, asking everything again as it goes: nebula stops a
//! worktree's threads before git gets to refuse, so git is asked first, once
//! the threads are archived and nothing writes there any more.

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
}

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
    let landed = m.landed(tree, &head).await?;
    for t in tree.open() {
        let why = match m.last_word(tree, t).await {
            Ok(w) => open_question(&w, &landed),
            Err(why) => Some(why),
        };
        if let Some(why) = why {
            return Err(format!("{} {why}", t.name));
        }
    }
    Ok((head, landed))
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
    let gone = async {
        for t in &pending.archived {
            m.archive(t).await?;
        }
        still(file, m, tree, &head, now).await?;
        if let Some(script) = &script {
            notes.extend(m.script(tree, script).await);
            still(file, m, tree, &head, now).await?;
        }
        m.remove(tree).await
    }
    .await;
    if let Err(why) = gone {
        // Left pending when nebula can't be told: the next look does it.
        for t in &pending.archived {
            m.unarchive(t).await?;
        }
        store::change(file, |s| s.pending.retain(|p| p != &pending))?;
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
    let s = store::read(file)?;
    let mut kept = Vec::new();
    let mut removed = None;
    if !s.off {
        let heard = s.notes.iter().any(|n| n.desktop);
        for tree in m.trees().into_iter().filter(|t| !t.is_main) {
            let why = if removed.is_some() {
                // Its turn comes at the next look; what's known of it stands.
                match s.kept.iter().find(|k| k.worktree == tree.id) {
                    Some(k) => k.why.clone(),
                    None => continue,
                }
            } else if !heard {
                "the desktop app hasn't said yet which threads you've pinned".into()
            } else {
                match judge(m, &tree, &s, now).await {
                    Err(why) => why,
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
    store::change(file, |s| s.kept = kept)?;
    Ok(removed)
}
