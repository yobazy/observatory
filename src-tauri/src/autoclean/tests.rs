//! What stays and what goes (rules.rs), and one look with a stand-in for
//! nebula, git, GitHub and the logs (run.rs): the order things go in, and
//! what happens when something changes, or nebula goes away, halfway.

use super::reply::Word;
use super::rules::{holds, stays, Thread, Tree};
use super::run::{tick, Landed, Machine};
use super::store::{self, Hold, Note, Script};
use crate::health::lease::{Lease, Role};
use std::path::PathBuf;
use std::sync::Mutex;

const MIN: i64 = 60_000;
const NOW: i64 = 1_800_000_000_000;

fn thread(id: &str, name: &str) -> Thread {
    Thread {
        id: id.into(),
        name: name.into(),
        kind: "claude".into(),
        status: "finished".into(),
        changed_at: NOW - 31 * MIN,
        session: Some(format!("s-{id}")),
        ..Thread::default()
    }
}

fn tree() -> Tree {
    Tree {
        id: "w1".into(),
        path: "/code/shop-worktrees/fix".into(),
        branch: "fix".into(),
        repo: "/code/shop".into(),
        project: "shop".into(),
        threads: vec![thread("a1", "Fix the cart"), thread("a2", "Review it")],
        ..Tree::default()
    }
}

fn hold(agent: &str, why: &str) -> Hold {
    Hold {
        agent: Some(agent.into()),
        why: why.into(),
        ..Hold::default()
    }
}

fn why(change: impl FnOnce(&mut Tree)) -> Option<String> {
    let mut t = tree();
    change(&mut t);
    stays(&t, &[], NOW)
}

#[test]
fn threads_finished_for_30_minutes_let_it_go() {
    assert_eq!(why(|_| {}), None);
    let soon = "its threads finished less than 30 minutes ago";
    assert_eq!(
        why(|t| t.threads[1].changed_at = NOW - 29 * MIN).as_deref(),
        Some(soon)
    );
    // Archived ones have been put away; one just now may be brought back.
    assert_eq!(
        why(|t| {
            t.threads[0].archived = true;
            t.threads[0].archived_at = NOW - 31 * MIN;
            t.threads[0].status = "terminated".into();
        }),
        None
    );
    assert_eq!(
        why(|t| {
            t.threads[0].archived = true;
            t.threads[0].archived_at = NOW - MIN;
        })
        .as_deref(),
        Some(soon)
    );
}

#[test]
fn a_thread_still_at_it_keeps_the_worktree() {
    for (status, said) in [
        ("running", "Fix the cart is working"),
        ("needs_feedback", "Fix the cart is waiting on your answer"),
        ("fresh", "Fix the cart hasn't started"),
        ("terminated", "Fix the cart stopped before it finished"),
        ("disconnected", "Fix the cart stopped before it finished"),
    ] {
        assert_eq!(
            why(|t| t.threads[0].status = status.into()).as_deref(),
            Some(said)
        );
    }
}

#[test]
fn the_main_checkout_an_unused_one_and_one_with_a_terminal_open_stay() {
    assert_eq!(
        why(|t| t.is_main = true).as_deref(),
        Some("it's the project's main checkout")
    );
    assert_eq!(
        why(|t| t.threads.clear()).as_deref(),
        Some("no thread has worked in it")
    );
    assert_eq!(
        why(|t| t.terminal = true).as_deref(),
        Some("a terminal is open there")
    );
    assert_eq!(
        why(|t| t.threads[1].special = true).as_deref(),
        Some("Review it isn't an ordinary thread")
    );
}

#[test]
fn what_an_app_holds_keeps_the_worktree() {
    for (what, said) in [
        ("pinned", "Review it is pinned"),
        ("flagged", "Review it is flagged to follow up"),
        ("reminder", "you asked to be reminded of Review it"),
        ("draft", "Review it has a message you haven't sent"),
        ("queued", "Review it has a message queued"),
        ("open", "Review it is open in front of you"),
        ("lead", "Review it is a lead"),
        ("mail", "Review it has mail from another thread"),
        ("something new", "the app is holding Review it"),
    ] {
        assert_eq!(
            stays(&tree(), &[hold("a2", what)], NOW).as_deref(),
            Some(said)
        );
    }
    let on_tree = |what: &str| Hold {
        worktree: Some("w1".into()),
        why: what.into(),
        ..Hold::default()
    };
    assert_eq!(
        stays(&tree(), &[on_tree("schedule")], NOW).as_deref(),
        Some("a scheduled task works in it")
    );
    assert_eq!(
        stays(
            &tree(),
            &[Hold {
                path: Some("/code/shop-worktrees/fix".into()),
                why: "note".into(),
                ..Hold::default()
            }],
            NOW
        )
        .as_deref(),
        Some("you left a note on it")
    );
    assert_eq!(stays(&tree(), &[hold("other", "pinned")], NOW), None);
}

#[test]
fn a_pin_outlives_its_app_and_an_open_thread_doesnt() {
    let note = |at| Note {
        client: "mac".into(),
        holds: vec![hold("a1", "pinned"), hold("a2", "open")],
        at,
        ..Note::default()
    };
    assert_eq!(holds(&[note(NOW - MIN)], &[], NOW).len(), 2);
    let days_later = holds(&[note(NOW - 5000 * MIN)], &[], NOW);
    assert_eq!(days_later, vec![hold("a1", "pinned")]);
}

#[test]
fn only_a_page_that_held_nothing_is_forgotten_after_a_day() {
    let day = 24 * 60 * MIN;
    let note = |client: &str, desktop, holds, at| Note {
        client: client.into(),
        desktop,
        holds,
        at,
        ..Note::default()
    };
    let mut s = Store::default();
    s.noted(note("window", false, vec![], NOW - day));
    s.noted(note("phone", false, vec![hold("a1", "draft")], NOW - day));
    s.noted(note("mac", true, vec![], NOW - day));
    s.noted(note("page", false, vec![], NOW - MIN));
    s.noted(note("page", false, vec![], NOW));
    let left: Vec<_> = s.notes.iter().map(|n| n.client.as_str()).collect();
    assert_eq!(left, ["phone", "mac", "page"]);
}

/// A machine of one worktree, which does what it's told and says in what order.
struct Fake {
    trees: Mutex<Vec<Tree>>,
    did: Mutex<Vec<String>>,
    holds: Mutex<Vec<Hold>>,
    local: Mutex<Result<String, String>>,
    landed: Result<Landed, String>,
    word: Result<Word, String>,
    remove: Result<(), String>,
    branch: Result<(), String>,
    /// nebula has gone away.
    gone: Mutex<bool>,
    /// Done as soon as a call of this name starts.
    #[allow(clippy::type_complexity)]
    on: (&'static str, Option<Box<dyn Fn(&Fake) + Send + Sync>>),
}

impl Fake {
    fn new() -> Fake {
        Fake {
            trees: Mutex::new(vec![tree()]),
            did: Mutex::default(),
            holds: Mutex::default(),
            local: Mutex::new(Ok("c1".into())),
            landed: Ok(vec![12]),
            word: Ok(Word {
                reply: "Fixed.\n\n✅ Safe to close".into(),
                earlier: vec![],
            }),
            remove: Ok(()),
            branch: Ok(()),
            gone: Mutex::new(false),
            on: ("", None),
        }
    }

    fn when(mut self, call: &'static str, f: impl Fn(&Fake) + Send + Sync + 'static) -> Fake {
        self.on = (call, Some(Box::new(f)));
        self
    }

    fn act(&self, call: &str, what: &str) -> Result<(), String> {
        self.did.lock().unwrap().push(format!("{call} {what}"));
        if let (true, Some(f)) = (self.on.0 == call, &self.on.1) {
            f(self);
        }
        if *self.gone.lock().unwrap() {
            return Err("nebula isn't running".into());
        }
        Ok(())
    }

    fn set_archived(&self, id: &str, to: bool) {
        for t in self.trees.lock().unwrap().iter_mut() {
            for a in t.threads.iter_mut().filter(|a| a.id == id) {
                a.archived = to;
                a.archived_at = if to { NOW } else { 0 };
            }
        }
    }

    fn did(&self) -> Vec<String> {
        std::mem::take(&mut self.did.lock().unwrap())
    }

    fn archived(&self) -> usize {
        let trees = self.trees.lock().unwrap();
        let all = trees.iter().flat_map(|t| &t.threads);
        all.filter(|a| a.archived).count()
    }
}

impl Machine for Fake {
    fn trees(&self) -> Vec<Tree> {
        self.trees.lock().unwrap().clone()
    }
    fn holds(&self) -> Result<Vec<Hold>, String> {
        Ok(self.holds.lock().unwrap().clone())
    }
    async fn local(&self, _: &Tree, head: Option<&str>) -> Result<String, String> {
        let now = self.local.lock().unwrap().clone()?;
        match head {
            Some(h) if h != now => Err("it has new commits since it was checked".into()),
            _ => Ok(now),
        }
    }
    async fn landed(&self, _: &Tree, _: &str) -> Result<Landed, String> {
        self.act("landed", "")?;
        self.landed.clone()
    }
    async fn last_word(&self, _: &Tree, _: &Thread) -> Result<Word, String> {
        match &self.word {
            Ok(w) => Ok(Word {
                reply: w.reply.clone(),
                earlier: vec![],
            }),
            Err(e) => Err(e.clone()),
        }
    }
    async fn archive(&self, id: &str) -> Result<(), String> {
        self.act("archive", id)?;
        self.set_archived(id, true);
        Ok(())
    }
    async fn unarchive(&self, id: &str) -> Result<(), String> {
        self.act("unarchive", id)?;
        self.set_archived(id, false);
        Ok(())
    }
    async fn script(&self, _: &Tree, s: &Script) -> Option<String> {
        self.act("script", s.command.as_deref().unwrap_or("")).err()
    }
    async fn remove(&self, t: &Tree) -> Result<(), String> {
        self.act("remove", &t.path)?;
        self.remove.clone()?;
        self.trees.lock().unwrap().clear();
        Ok(())
    }
    async fn drop_branch(&self, t: &Tree, head: &str) -> Result<(), String> {
        self.act("branch", &format!("{} at {head}", t.branch))?;
        self.branch.clone()
    }
    async fn sweep(&self, _: &Tree) {
        let _ = self.act("sweep", "");
    }
}

/// A folder of its own for the file and the lease, with the Mac's note in it.
struct Place(PathBuf);

impl Place {
    fn new(name: &str) -> Place {
        let dir = std::env::temp_dir().join(format!("obs-autoclean-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let p = Place(dir);
        p.note(vec![]);
        p
    }
    fn file(&self) -> PathBuf {
        store::path(&self.0, "k")
    }
    fn lease(&self, role: Role) -> Lease {
        Lease::named(&self.0, super::LEASE, "k", role)
    }
    fn note(&self, holds: Vec<Hold>) {
        let note = Note {
            client: "mac".into(),
            desktop: true,
            holds,
            at: NOW,
            ..Note::default()
        };
        store::change(&self.file(), |s| s.noted(note)).unwrap();
    }
    async fn look(&self, m: &Fake) -> Option<String> {
        let mut lease = self.lease(Role::App);
        tick(&self.file(), &mut lease, m, NOW).await.unwrap();
        let kept = store::read(&self.file()).unwrap().kept;
        kept.first().map(|k| k.why.clone())
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

const NOTHING_DONE: [&str; 1] = ["landed "];

#[tokio::test]
async fn a_merged_one_goes_threads_first_then_the_worktree_then_its_branch() {
    let (p, m) = (Place::new("goes"), Fake::new());
    assert_eq!(p.look(&m).await, None);
    assert_eq!(
        m.did(),
        [
            "landed ",
            "archive a1",
            "archive a2",
            "remove /code/shop-worktrees/fix",
            "branch fix at c1",
            "sweep "
        ]
    );
    let s = store::read(&p.file()).unwrap();
    assert!(s.pending.is_empty());
    let r = &s.log[0];
    assert_eq!((r.why.as_str(), r.head.as_str()), ("#12 merged", "c1"));
    assert_eq!(r.threads[1].name, "Review it");
    assert_eq!(r.threads[1].session.as_deref(), Some("s-a2"));
    assert_eq!(r.note, None);
}

#[tokio::test]
async fn what_git_github_or_a_log_says_keeps_it_and_nothing_is_touched() {
    let p = Place::new("stays");
    let mut m = Fake::new();
    *m.local.get_mut().unwrap() = Err("it has uncommitted changes".into());
    assert_eq!(p.look(&m).await.unwrap(), "it has uncommitted changes");
    assert!(m.did().is_empty());

    let mut m = Fake::new();
    m.landed = Err("its last commit isn't in what #12 merged".into());
    assert_eq!(
        p.look(&m).await.unwrap(),
        "its last commit isn't in what #12 merged"
    );
    assert_eq!(m.did(), NOTHING_DONE);

    let mut m = Fake::new();
    m.word = Err("stopped at a usage limit".into());
    assert_eq!(
        p.look(&m).await.unwrap(),
        "Fix the cart stopped at a usage limit"
    );
    assert_eq!(m.did(), NOTHING_DONE);

    let mut m = Fake::new();
    m.word = Ok(Word {
        reply: "Merged. Should I also update the docs?".into(),
        earlier: vec![],
    });
    assert_eq!(
        p.look(&m).await.unwrap(),
        "Fix the cart asked you something"
    );
    assert_eq!(m.did(), NOTHING_DONE);
}

#[tokio::test]
async fn turned_off_or_before_the_desktop_app_has_spoken_nothing_goes() {
    let (p, m) = (Place::new("off"), Fake::new());
    store::change(&p.file(), |s| s.off = true).unwrap();
    assert_eq!(p.look(&m).await, None);
    assert!(m.did().is_empty());

    // Only the phone has said anything: the Mac may have pins.
    store::change(&p.file(), |s| {
        s.off = false;
        s.notes[0].desktop = false;
    })
    .unwrap();
    assert_eq!(
        p.look(&m).await.unwrap(),
        "the desktop app hasn't said yet which threads you've pinned"
    );
    assert!(m.did().is_empty());
}

#[tokio::test]
async fn a_commit_just_before_removal_keeps_it_and_brings_its_threads_back() {
    let p = Place::new("push");
    let m = Fake::new().when("archive", |m| *m.local.lock().unwrap() = Ok("c2".into()));
    assert_eq!(
        p.look(&m).await.unwrap(),
        "it has new commits since it was checked"
    );
    assert_eq!(
        m.did(),
        [
            "landed ",
            "archive a1",
            "archive a2",
            "unarchive a1",
            "unarchive a2"
        ]
    );
    assert_eq!(m.archived(), 0);
    assert!(store::read(&p.file()).unwrap().log.is_empty());
}

#[tokio::test]
async fn a_thread_that_starts_while_github_is_asked_isnt_archived() {
    let p = Place::new("starts");
    let m = Fake::new().when("landed", |m| {
        m.trees.lock().unwrap()[0].threads[0].status = "running".into()
    });
    assert_eq!(
        p.look(&m).await.unwrap(),
        "something changed there just now"
    );
    assert_eq!(m.did(), NOTHING_DONE);
}

#[tokio::test]
async fn a_pin_or_a_new_thread_while_its_archiving_brings_it_back() {
    let p = Place::new("pin");
    let m = Fake::new().when("archive", |m| {
        m.holds.lock().unwrap().push(hold("a1", "pinned"))
    });
    p.look(&m).await;
    assert!(!m.did().iter().any(|d| d.starts_with("remove")));
    assert_eq!(m.archived(), 0);

    let m = Fake::new().when("archive", |m| {
        let mut trees = m.trees.lock().unwrap();
        if trees[0].threads.len() == 2 {
            trees[0].threads.push(thread("a3", "Another"));
        }
    });
    assert_eq!(p.look(&m).await.unwrap(), "someone is back in it");
    assert!(!m.did().iter().any(|d| d.starts_with("remove")));
}

#[tokio::test]
async fn git_refusing_the_removal_brings_its_threads_back() {
    let (p, mut m) = (Place::new("refuses"), Fake::new());
    m.remove = Err("contains modified or untracked files".into());
    assert_eq!(
        p.look(&m).await.unwrap(),
        "contains modified or untracked files"
    );
    assert_eq!(m.archived(), 0);
    let s = store::read(&p.file()).unwrap();
    assert!(s.log.is_empty() && s.pending.is_empty());
}

#[tokio::test]
async fn the_archive_script_runs_before_the_last_check() {
    let p = Place::new("script");
    store::change(&p.file(), |s| {
        s.notes[0].scripts = vec![Script {
            repo: "/code/shop".into(),
            command: Some("make down".into()),
            orca: false,
        }]
    })
    .unwrap();
    let m = Fake::new().when("script", |m| {
        *m.local.lock().unwrap() = Err("it has uncommitted changes".into())
    });
    assert_eq!(p.look(&m).await.unwrap(), "it has uncommitted changes");
    let did = m.did();
    assert_eq!(did[3], "script make down");
    assert!(!did.iter().any(|d| d.starts_with("remove")));
    assert_eq!(m.archived(), 0);
}

#[tokio::test]
async fn a_branch_that_has_to_stay_is_said_in_the_log() {
    let (p, mut m) = (Place::new("branch"), Fake::new());
    m.branch = Err("it's checked out elsewhere".into());
    p.look(&m).await;
    let log = store::read(&p.file()).unwrap().log;
    assert_eq!(
        log[0].note.as_deref(),
        Some("the branch stayed: it's checked out elsewhere")
    );
}

#[tokio::test]
async fn of_two_copies_of_the_app_one_cleans() {
    let (p, m) = (Place::new("two"), Fake::new());
    let mut serve = p.lease(Role::Serve);
    assert!(serve.tick(NOW));
    let mut app = p.lease(Role::App);
    assert_eq!(tick(&p.file(), &mut app, &m, NOW).await, Ok(None));
    assert!(m.did().is_empty());
    let gone = tick(&p.file(), &mut serve, &m, NOW).await.unwrap();
    assert_eq!(gone.unwrap().branch, "fix");
}

#[tokio::test]
async fn nebula_going_away_halfway_is_put_back_and_started_over() {
    let p = Place::new("halfway");
    let mut m = Fake::new().when("remove", |m| *m.gone.lock().unwrap() = true);
    p.look(&m).await;
    assert_eq!(m.archived(), 2);
    let s = store::read(&p.file()).unwrap();
    assert_eq!((s.pending.len(), s.log.len()), (1, 0));

    // It's back, with a change made meanwhile: the threads are put back, and it stays.
    m.on = ("", None);
    *m.gone.get_mut().unwrap() = false;
    *m.local.get_mut().unwrap() = Err("it has uncommitted changes".into());
    m.did();
    assert_eq!(p.look(&m).await.unwrap(), "it has uncommitted changes");
    assert_eq!(m.did(), ["unarchive a1", "unarchive a2"]);
    assert!(store::read(&p.file()).unwrap().pending.is_empty());
}

#[tokio::test]
async fn a_removal_that_went_through_unheard_is_logged_later() {
    let p = Place::new("unheard");
    let m = Fake::new().when("remove", |m| {
        *m.gone.lock().unwrap() = true;
        m.trees.lock().unwrap().clear();
    });
    p.look(&m).await;
    assert!(store::read(&p.file()).unwrap().log.is_empty());
    *m.gone.lock().unwrap() = false;
    p.look(&m).await;
    let s = store::read(&p.file()).unwrap();
    assert_eq!(s.log[0].path, "/code/shop-worktrees/fix");
    assert!(s.pending.is_empty());
}

#[tokio::test]
async fn a_file_that_cant_be_made_out_cleans_nothing() {
    let (p, m) = (Place::new("garbled"), Fake::new());
    std::fs::write(p.file(), "{ half").unwrap();
    let mut lease = p.lease(Role::App);
    assert!(tick(&p.file(), &mut lease, &m, NOW).await.is_err());
    assert!(m.did().is_empty());
}

#[test]
fn an_apps_next_note_takes_its_last_ones_place() {
    let p = Place::new("notes");
    p.note(vec![hold("a1", "draft")]);
    p.note(vec![hold("a2", "pinned")]);
    let notes = store::read(&p.file()).unwrap().notes;
    assert_eq!(notes.len(), 1);
    assert_eq!(notes[0].holds, vec![hold("a2", "pinned")]);
}
