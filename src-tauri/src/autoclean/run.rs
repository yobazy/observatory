//! One look over a machine's worktrees, and the removal of one. Each look
//! takes at most one away, asking everything again as it goes: nebula stops a
//! worktree's threads before git gets to refuse, so git is asked first, once
//! the threads are archived and nothing writes there any more.

use super::checks::At;
use super::named::Tie;
use super::reply::{open_question, open_question_elsewhere, unanswered, unanswered_elsewhere};
use super::rules::{self, Match, Rule, Thread, Tree, DAY_MS};
use super::store::{self, Gone, Hold, Kept, Pending, Removed, Script, Store};
use super::word::Word;
use crate::gh::landed::Fate;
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
    async fn local(&self, tree: &Tree, head: Option<&str>) -> Result<At, String>;
    /// When anything last changed in its files (ms). `now`: asked afresh, and
    /// an error while a process is in it.
    async fn touched(&self, tree: &Tree, now: bool) -> Result<i64, String>;
    /// Where the commit's work is, by GitHub. `now`: asked afresh.
    async fn fate(&self, tree: &Tree, head: &str, now: bool) -> Result<Fate, String>;
    /// The project's threads elsewhere whose logs have a worktree made outside
    /// its own folder in them, or that are tied to it otherwise (named.rs).
    async fn named_by(&self, tree: &Tree) -> Result<Vec<super::named::User>, String>;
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

/// How a thread's last reply is held against letting it go.
type Judge = fn(&Word, &[u64]) -> Option<String>;

/// What a thread there still wants, or is at.
async fn wants<M: Machine>(m: &M, tree: &Tree, landed: &Landed, by: Judge) -> Option<String> {
    for t in tree.open() {
        if let Some(why) = wanted(m, tree, t, landed, by).await {
            return Some(format!("{} {why}", t.name));
        }
    }
    None
}

async fn wanted<M: Machine>(
    m: &M,
    tree: &Tree,
    t: &Thread,
    landed: &Landed,
    by: Judge,
) -> Option<String> {
    let why = match m.last_word(tree, t).await {
        Ok(w) => by(&w, landed),
        Err(why) => Some(why),
    };
    match why {
        None if m.typed(t).await => Some("may have words typed in its terminal".into()),
        why => why,
    }
}

/// The thread elsewhere that may come back to a worktree made outside the
/// project's own folder, and why: something ties it there, and it isn't done
/// with itself. `by` is how its last reply is held against that, and
/// `by_log` when nothing but its log ties it there.
async fn used_by<M: Machine>(
    m: &M,
    tree: &Tree,
    holds: &[Hold],
    landed: &Landed,
    now: i64,
    (by, by_log): (Judge, Judge),
) -> Result<Option<String>, String> {
    for user in m.named_by(tree).await? {
        let mut at = user.busy(holds, now);
        if at.is_none() {
            let by = if user.tie == Tie::Named { by_log } else { by };
            let wants = wanted(m, &user.home, &user.thread, landed, by).await;
            at = wants.map(|why| format!("it {why}"));
        }
        if let Some(at) = at {
            return Ok(Some(user.who(&at)));
        }
    }
    Ok(None)
}

/// A worktree nothing holds.
struct Found {
    is: Match,
    landed: Option<Landed>,
    /// Main has everything its branch does, so that can go too.
    branch_goes: bool,
    /// Why it stays while no rule takes it.
    why: String,
}

/// Why one stays. `unsure`: that couldn't be told, as with GitHub out of
/// reach, so a rule may yet take it.
struct Stays {
    why: String,
    unsure: bool,
}

impl From<String> for Stays {
    fn from(why: String) -> Stays {
        Stays { why, unsure: false }
    }
}

fn unsure(why: String) -> Stays {
    Stays { why, unsure: true }
}

/// What the rules go by for one worktree, or why it stays whatever they say.
/// The one place that's judged: a look removes by it, and Settings lists it.
async fn judge<M: Machine>(m: &M, tree: &Tree, s: &Store, now: i64) -> Result<Found, Stays> {
    let holds = rules::holds(&s.notes, &m.holds().map_err(unsure)?, now);
    if let Some(why) = rules::stays(tree, &holds, now) {
        return Err(why.into());
    }
    let at = m.local(tree, None).await.map_err(|why| Stays {
        unsure: why.starts_with("couldn't ask git"),
        why,
    })?;
    let before = |r: &&store::Refused| r.worktree == tree.id && r.head == at.head;
    if let Some(r) = s.refused.iter().find(before) {
        if now - r.at < AGAIN_MS {
            return Err(format!("it couldn't be removed: {}", r.why).into());
        }
    }
    let rested = tree.rested_at().unwrap_or(0);
    let mut old = now - rested >= DAY_MS;
    let mut why = String::from("nothing was committed in it");
    let mut landed = None;
    if at.worked || old {
        let fate = m.fate(tree, &at.head, false).await.map_err(unsure)?;
        match fate.landed {
            Ok(prs) if at.worked => landed = Some(prs),
            Err(not) if at.worked => why = not,
            _ => {}
        }
        if let Some(open) = fate.open {
            if landed.is_none() {
                return Err(open.into());
            }
            old = false;
        }
    }
    // A commit on no branch, or that no remote has, is only here.
    if at.worked && landed.is_none() && (at.unpushed || on_no_branch(tree)) {
        old = false;
    }
    if landed.is_none() && !old {
        return Err(why.into());
    }
    let prs = landed.clone().unwrap_or_default();
    if tree.outside {
        let by: (Judge, Judge) = (open_question, open_question_elsewhere);
        let who = used_by(m, tree, &holds, &prs, now, by).await;
        if let Some(who) = who.map_err(unsure)? {
            return Err(format!("{who} may be using it").into());
        }
    } else if old {
        // One a thread elsewhere made with git: nebula has no thread in it.
        let by: (Judge, Judge) = (unanswered, unanswered_elsewhere);
        let who = used_by(m, tree, &holds, &prs, now, by).await;
        if let Some(who) = who.map_err(unsure)? {
            if landed.is_none() {
                return Err(format!("{who} may be using it").into());
            }
            old = false;
        }
    }
    let open = wants(m, tree, &prs, open_question).await;
    let quiet = if old && wants(m, tree, &prs, unanswered).await.is_none() {
        let touched = m.touched(tree, false).await.map_err(unsure)?;
        Some(touched.max(rested)).filter(|at| now - at >= DAY_MS)
    } else {
        None
    };
    let merged = landed.is_some() && open.is_none() && !tree.unused();
    if merged || quiet.is_some() {
        m.leftover(tree, false).await?;
    }
    if tree.unused() {
        why = "no thread has worked in it".into();
    } else if merged {
        why = "cleaning up merged worktrees is off".into();
    } else if let Some(open) = &open {
        why = open.clone();
    }
    Ok(Found {
        is: Match {
            worktree: tree.id.clone(),
            path: tree.path.clone(),
            branch: tree.branch.clone(),
            project: tree.project.clone(),
            head: at.head,
            merged,
            unchanged: !at.worked && open.is_none(),
            quiet,
            held: None,
        },
        branch_goes: landed.is_some() || !at.worked,
        landed,
        why,
    })
}

fn on_no_branch(tree: &Tree) -> bool {
    tree.branch.is_empty() || tree.branch.starts_with("detached")
}

/// Everything still as it was judged, now its threads are archived.
async fn still<M: Machine>(
    file: &Path,
    m: &M,
    tree: &Tree,
    found: &Found,
    now: i64,
) -> Result<(), String> {
    let s = store::read(file)?;
    if found.is.due(&s.rules(), now).is_none() {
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
    m.local(tree, Some(&found.is.head)).await.map(|_| ())
}

/// The rest of a worktree that stays though its work landed and its threads
/// are done, once for each commit.
async fn tidy<M: Machine>(file: &Path, m: &M, tree: &Tree, s: &Store) -> Result<(), String> {
    if tree.outside || tree.unused() || wants(m, tree, &Vec::new(), open_question).await.is_some() {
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
    found: &Found,
    rule: Rule,
    now: i64,
) -> Result<Removed, String> {
    // The rules that go by age ask again when that was, for a process, and for
    // a pull request opened since.
    if rule != Rule::Merged {
        if let Some(open) = m.fate(tree, &found.is.head, true).await?.open {
            return Err(open);
        }
        if m.touched(tree, true).await? > found.is.quiet.unwrap_or(0) {
            return Err("something changed there just now".into());
        }
    }
    // GitHub and the logs took a while: nothing may have moved meanwhile.
    let holds = rules::holds(&store::read(file)?.notes, &m.holds()?, now);
    if !m.trees().contains(tree) || rules::stays(tree, &holds, now).is_some() {
        return Err("something changed there just now".into());
    }
    let head = &found.is.head;
    let days = (now - found.is.quiet.unwrap_or(now)) / DAY_MS;
    let why = match (rule, found.landed.as_ref().and_then(|l| l.first())) {
        (Rule::Merged, Some(n)) => format!("#{n} merged"),
        (Rule::Merged, None) => "everything in it is in main".into(),
        (Rule::Unchanged, _) => "nothing was changed in it".into(),
        (Rule::Idle, _) => format!("nobody touched it for {days} days"),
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
        still(file, m, tree, found, now).await?;
        if let Some(script) = &script {
            last_step = true;
            notes.extend(m.script(tree, script).await);
            still(file, m, tree, found, now).await?;
        }
        if let Err(why) = m.leftover(tree, true).await {
            last_step = true;
            return Err(why);
        }
        still(file, m, tree, found, now).await?;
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
                    head: head.clone(),
                    why: why.clone(),
                    at: now,
                });
            }
        })?;
        return Err(why);
    }
    if on_no_branch(tree) {
        // There's none to delete.
    } else if !found.branch_goes {
        notes.push("the branch stayed: its commits aren't in main".into());
    } else if let Err(e) = m.drop_branch(tree, head).await {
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
    let rules = s.rules();
    let (mut kept, mut matches, mut unsure) = (Vec::new(), Vec::new(), Vec::new());
    let mut removed = None;
    let heard = s.notes.iter().any(|n| n.desktop) || now - s.since >= FIRST_MS;
    for tree in m.trees().into_iter().filter(|t| !t.is_main) {
        let why = if removed.is_some() {
            // Its turn comes at the next look; what's known of it stands.
            matches.extend(s.matches.iter().find(|x| x.worktree == tree.id).cloned());
            let known = s.kept.iter().find(|k| k.worktree == tree.id);
            // One no look has judged yet isn't on the list either.
            if s.looked == 0 || known.is_none() || s.unsure.contains(&tree.id) {
                unsure.push(tree.id.clone());
            }
            // Said to stay all the same, or it's forgotten that you haven't seen it.
            known.map_or("it hasn't been looked at yet".into(), |k| k.why.clone())
        } else if !heard {
            "its machine waits a day, once, to hear which threads you've pinned".into()
        } else {
            let mut tried = false;
            let why = match judge(m, &tree, &s, now).await {
                Err(is) => {
                    if is.unsure {
                        unsure.push(tree.id.clone());
                    }
                    is.why
                }
                Ok(mut found) => {
                    let gone = match found.is.due(&rules, now) {
                        Some(rule) if rule != Rule::Merged && s.unseen.contains(&tree.id) => {
                            Err("it wasn't on the list when you turned the rule on".into())
                        }
                        Some(rule) => {
                            tried = true;
                            clear(file, m, &tree, &found, rule, now).await
                        }
                        None => Err(found.why.clone()),
                    };
                    match gone {
                        Err(why) => {
                            if found.is.merged || found.is.quiet.is_some() {
                                let due = found.is.due(&rules, now).is_some();
                                found.is.held = due.then(|| why.clone());
                                matches.push(found.is);
                            }
                            why
                        }
                        Ok(r) => {
                            removed = Some(r);
                            continue;
                        }
                    }
                }
            };
            let holds = rules::holds(&s.notes, &m.holds()?, now);
            if rules.merged && !tried && rules::stays(&tree, &holds, now).is_none() {
                tidy(file, m, &tree, &s).await?;
            }
            why
        };
        kept.push(Kept {
            worktree: tree.id,
            path: tree.path,
            why,
        });
    }
    store::change(file, |s| {
        s.refused
            .retain(|r| kept.iter().any(|k| k.worktree == r.worktree));
        s.tidied
            .retain(|id, _| kept.iter().any(|k| &k.worktree == id));
        s.unseen.retain(|w| kept.iter().any(|k| &k.worktree == w));
        s.kept = kept;
        s.matches = matches;
        s.unsure = unsure;
        if heard {
            s.looked = now;
        }
    })?;
    Ok(removed)
}
