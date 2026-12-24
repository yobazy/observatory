//! One look with a stand-in for nebula, git, GitHub and the logs (run.rs): the order things go in, and
//! what happens when something changes, or nebula goes away, halfway.

use super::checks::At;
use super::rules::{Thread, Tree};
use super::run::{tick, Machine};
use super::store::{self, Hold, Note, Script};
use super::word::Word;
use crate::gh::landed::Fate;
use crate::health::lease::{Lease, Role};
use std::path::PathBuf;
use std::sync::Mutex;

pub(super) const MIN: i64 = 60_000;
pub(super) const NOW: i64 = 1_800_000_000_000;

pub(super) fn thread(id: &str, name: &str) -> Thread {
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

pub(super) fn tree() -> Tree {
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

pub(super) fn hold(agent: &str, why: &str) -> Hold {
    Hold {
        agent: Some(agent.into()),
        why: why.into(),
        ..Hold::default()
    }
}

pub(super) fn at(head: &str) -> At {
    At {
        head: head.into(),
        worked: true,
        unpushed: false,
    }
}

pub(super) fn not_landed(why: &str) -> Fate {
    Fate {
        landed: Err(why.into()),
        open: None,
    }
}

/// A machine of one worktree, which does what it's told and says in what order.
pub(super) struct Fake {
    pub(super) trees: Mutex<Vec<Tree>>,
    did: Mutex<Vec<String>>,
    pub(super) holds: Mutex<Vec<Hold>>,
    pub(super) local: Mutex<Result<At, String>>,
    pub(super) fate: Result<Fate, String>,
    pub(super) touched: Mutex<i64>,
    /// A process is in it.
    pub(super) busy: bool,
    pub(super) word: Result<Word, String>,
    remove: Result<(), String>,
    branch: Result<(), String>,
    /// The threads elsewhere that name it.
    pub(super) named_by: Vec<Thread>,
    typed: bool,
    /// What a sandbox there says of a look, and of being stopped.
    left: [Result<(), String>; 2],
    /// nebula has gone away.
    gone: Mutex<bool>,
    /// Done as soon as a call of this name starts.
    #[allow(clippy::type_complexity)]
    on: (&'static str, Option<Box<dyn Fn(&Fake) + Send + Sync>>),
}

impl Fake {
    pub(super) fn new() -> Fake {
        Fake {
            trees: Mutex::new(vec![tree()]),
            did: Mutex::default(),
            holds: Mutex::default(),
            local: Mutex::new(Ok(at("c1"))),
            fate: Ok(Fate {
                landed: Ok(vec![12]),
                open: None,
            }),
            touched: Mutex::new(NOW - 31 * MIN),
            busy: false,
            word: Ok(Word {
                reply: "Fixed.\n\n✅ Safe to close".into(),
                ..Word::default()
            }),
            remove: Ok(()),
            branch: Ok(()),
            named_by: Vec::new(),
            typed: false,
            left: [Ok(()), Ok(())],
            gone: Mutex::new(false),
            on: ("", None),
        }
    }

    pub(super) fn when(
        mut self,
        call: &'static str,
        f: impl Fn(&Fake) + Send + Sync + 'static,
    ) -> Fake {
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

    pub(super) fn did(&self) -> Vec<String> {
        std::mem::take(&mut self.did.lock().unwrap())
    }

    pub(super) fn archived(&self) -> usize {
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
    async fn local(&self, _: &Tree, head: Option<&str>) -> Result<At, String> {
        let now = self.local.lock().unwrap().clone()?;
        match head {
            Some(h) if h != now.head => Err("it has new commits since it was checked".into()),
            _ => Ok(now),
        }
    }
    async fn touched(&self, _: &Tree, now: bool) -> Result<i64, String> {
        if now && self.busy {
            return Err("a process is working in it".into());
        }
        Ok(*self.touched.lock().unwrap())
    }
    async fn fate(&self, _: &Tree, _: &str, _: bool) -> Result<Fate, String> {
        self.act("landed", "")?;
        self.fate.clone()
    }
    async fn last_word(&self, _: &Tree, _: &Thread) -> Result<Word, String> {
        self.word.clone()
    }
    async fn named_by(&self, _: &Tree) -> Result<Vec<(Tree, Thread)>, String> {
        let home = tree();
        Ok(self
            .named_by
            .iter()
            .map(|t| (home.clone(), t.clone()))
            .collect())
    }
    async fn leftover(&self, _: &Tree, stop: bool) -> Result<(), String> {
        if stop {
            self.act("stop", "")?;
        }
        self.left[usize::from(stop)].clone()
    }
    async fn typed(&self, _: &Thread) -> bool {
        self.typed
    }
    async fn tidy(&self, _: &Tree, done: Option<&str>) -> Option<String> {
        self.act("tidy", done.unwrap_or("first")).ok()?;
        (done != Some("c1")).then(|| "c1".into())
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
pub(super) struct Place(PathBuf);

impl Place {
    pub(super) fn new(name: &str) -> Place {
        let dir = std::env::temp_dir().join(format!("obs-autoclean-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let p = Place(dir);
        p.note(vec![]);
        p
    }
    pub(super) fn file(&self) -> PathBuf {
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
    pub(super) async fn look(&self, m: &Fake) -> Option<String> {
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
            "stop ",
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
    assert_eq!(m.did(), ["tidy first"]);

    let mut m = Fake::new();
    m.typed = true;
    assert_eq!(
        p.look(&m).await.unwrap(),
        "Fix the cart may have words typed in its terminal"
    );
    assert_eq!(m.did(), NOTHING_DONE);

    let mut m = Fake::new();
    m.fate = Ok(not_landed("its last commit isn't in what #12 merged"));
    assert_eq!(
        p.look(&m).await.unwrap(),
        "its last commit isn't in what #12 merged"
    );
    assert!(!m.did().iter().any(|d| d.starts_with("archive")));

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
        ..Word::default()
    });
    assert_eq!(
        p.look(&m).await.unwrap(),
        "Fix the cart asked you something"
    );
    assert_eq!(m.did(), NOTHING_DONE);
}

#[tokio::test]
async fn turned_off_nothing_goes() {
    let (p, m) = (Place::new("off"), Fake::new());
    store::change(&p.file(), |s| s.off = true).unwrap();
    let why = p.look(&m).await;
    assert_eq!(why.unwrap(), "cleaning up merged worktrees is off");
    assert_eq!(m.did(), NOTHING_DONE);
    // Settings still says what it would take.
    assert!(store::read(&p.file()).unwrap().matches[0].merged);
}

#[tokio::test]
async fn with_no_app_anywhere_the_serve_waits_one_day_then_cleans_by_itself() {
    let (p, m) = (Place::new("alone"), Fake::new());
    std::fs::remove_file(p.file()).unwrap();
    let mut serve = p.lease(Role::Serve);
    let day = 24 * 60 * MIN;
    for at in [NOW, NOW + day - MIN] {
        assert_eq!(tick(&p.file(), &mut serve, &m, at).await, Ok(None));
    }
    assert!(m.did().is_empty());
    let why = &store::read(&p.file()).unwrap().kept[0].why;
    assert_eq!(
        why,
        "its machine waits a day, once, to hear which threads you've pinned"
    );
    let gone = tick(&p.file(), &mut serve, &m, NOW + day).await.unwrap();
    assert_eq!(gone.unwrap().threads.len(), 2);
}

#[tokio::test]
async fn one_made_elsewhere_needs_no_thread_and_stays_while_someone_uses_it() {
    let p = Place::new("outside");
    let mut m = Fake::new();
    {
        let t = &mut m.trees.get_mut().unwrap()[0];
        (t.outside, t.threads) = (true, vec![]);
    }
    let mut maker = tree().threads.remove(0);
    maker.name = "Fix the cart".into();
    let busy = "Fix the cart may be using it";
    // At work, only just finished, waiting on your answer, or pinned.
    for (status, at) in [
        ("running", 0),
        ("needs_feedback", 0),
        ("finished", NOW - MIN),
    ] {
        (maker.status, maker.changed_at) = (status.into(), at);
        m.named_by = vec![maker.clone()];
        assert_eq!(p.look(&m).await.unwrap(), busy);
    }
    (maker.status, maker.changed_at) = ("finished".into(), NOW - 60 * MIN);
    m.named_by = vec![maker.clone()];
    let done = std::mem::replace(&mut m.word, Err("asked you something".into()));
    assert_eq!(p.look(&m).await.unwrap(), busy);
    m.word = done;
    m.holds.lock().unwrap().push(Hold {
        agent: Some(maker.id.clone()),
        why: "pinned".into(),
        ..Hold::default()
    });
    assert_eq!(p.look(&m).await.unwrap(), busy);
    m.holds.lock().unwrap().clear();
    m.did();
    // Done with itself, it's done with that too.
    assert_eq!(p.look(&m).await, None);
    assert_eq!(m.did()[2], "remove /code/shop-worktrees/fix");
}

#[tokio::test]
async fn one_that_stays_though_its_done_is_tidied_once() {
    let (p, mut m) = (Place::new("tidy"), Fake::new());
    *m.local.get_mut().unwrap() = Err("it has a file git ignores, .env".into());
    p.look(&m).await;
    p.look(&m).await;
    assert_eq!(m.did(), ["tidy first", "tidy c1"]);
    // One that still wants something is left as it is.
    m.word = Err("left something running in the background".into());
    p.look(&m).await;
    assert!(m.did().is_empty());
}

#[tokio::test]
async fn a_commit_just_before_removal_keeps_it_and_brings_its_threads_back() {
    let p = Place::new("push");
    let m = Fake::new().when("archive", |m| *m.local.lock().unwrap() = Ok(at("c2")));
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

    // Not again at every look: its threads would be stopped each time.
    m.did();
    assert_eq!(
        p.look(&m).await.unwrap(),
        "it couldn't be removed: contains modified or untracked files"
    );
    assert!(!m.did().iter().any(|d| d.starts_with("archive")));
    // Until it moves on.
    *m.local.lock().unwrap() = Ok(at("c2"));
    p.look(&m).await;
    assert!(m.did().contains(&"archive a1".to_string()));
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
    assert_eq!(m.did(), ["unarchive a1", "unarchive a2", "tidy first"]);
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

#[path = "left_tests.rs"]
mod left;
