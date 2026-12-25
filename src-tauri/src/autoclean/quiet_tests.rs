//! The two rules that go by age (S171), on tests.rs's stand-in: what they take,
//! what keeps one from them, and that you've seen the list first.

use super::rules::{Rules, DAY_MS};
use super::store::{self, Hold};
use super::tests::{at, hold, not_landed, thread, Fake, Place, NOW};
use super::word::Word;
use crate::gh::landed::Fate;

const OFF: Rules = Rules {
    merged: false,
    unchanged: false,
    idle_days: None,
};
const UNCHANGED: Rules = Rules {
    unchanged: true,
    ..OFF
};
const IDLE: Rules = Rules {
    idle_days: Some(30),
    ..OFF
};

/// One whose threads finished and files last changed `days` ago.
fn rested(days: i64) -> Fake {
    let mut m = Fake::new();
    let then = NOW - days * DAY_MS;
    for t in &mut m.trees.get_mut().unwrap()[0].threads {
        t.changed_at = then;
    }
    *m.touched.get_mut().unwrap() = then;
    m.fate = Ok(not_landed("it isn't in main"));
    m
}

fn unchanged(days: i64) -> Fake {
    let mut m = rested(days);
    m.local.get_mut().unwrap().as_mut().unwrap().worked = false;
    m
}

fn go_by(p: &Place, rules: Rules) {
    store::change(&p.file(), |s| {
        s.off = !rules.merged;
        s.unchanged = rules.unchanged;
        s.idle_days = rules.idle_days;
    })
    .unwrap();
}

fn went(m: &Fake) -> bool {
    m.did().iter().any(|d| d.starts_with("remove"))
}

#[tokio::test]
async fn both_are_off_to_begin_with_and_only_listed() {
    let p = Place::new("q-off");
    for m in [unchanged(40), rested(40)] {
        assert!(p.look(&m).await.is_some());
        assert!(!m.did().iter().any(|d| d.starts_with("archive")));
        let s = store::read(&p.file()).unwrap();
        assert_eq!(s.matches[0].quiet, Some(NOW - 40 * DAY_MS));
        assert!(!s.matches[0].merged);
    }
}

#[tokio::test]
async fn an_unchanged_one_goes_after_a_day_with_its_branch() {
    let p = Place::new("q-unchanged");
    go_by(&p, UNCHANGED);
    // Done for half an hour only: a merged one would go.
    let mut m = Fake::new();
    m.local.get_mut().unwrap().as_mut().unwrap().worked = false;
    assert_eq!(p.look(&m).await.unwrap(), "nothing was committed in it");
    let m = rested(5);
    assert_eq!(p.look(&m).await.unwrap(), "it isn't in main");
    let m = unchanged(2);
    assert_eq!(p.look(&m).await, None);
    assert!(m.did().contains(&"branch fix at c1".to_string()));
    let log = store::read(&p.file()).unwrap().log;
    assert_eq!(log[0].why, "nothing was changed in it");
}

#[tokio::test]
async fn an_idle_one_goes_after_its_days_and_leaves_its_branch() {
    let p = Place::new("q-idle");
    go_by(&p, IDLE);
    let m = rested(29);
    assert_eq!(p.look(&m).await.unwrap(), "it isn't in main");
    // Its threads are long done, but a file there isn't.
    let mut m = rested(40);
    *m.touched.get_mut().unwrap() = NOW - 3 * DAY_MS;
    assert!(p.look(&m).await.is_some());
    let m = rested(31);
    assert_eq!(p.look(&m).await, None);
    assert!(!m.did().iter().any(|d| d.starts_with("branch")));
    let log = store::read(&p.file()).unwrap().log;
    assert_eq!(log[0].why, "nobody touched it for 31 days");
    assert!(log[0]
        .note
        .as_ref()
        .unwrap()
        .starts_with("the branch stayed"));
}

#[tokio::test]
async fn an_idle_one_neednt_say_its_done_but_a_question_keeps_it() {
    let p = Place::new("q-asks");
    go_by(&p, IDLE);
    let say = |reply: &str| {
        Ok(Word {
            reply: reply.into(),
            ..Word::default()
        })
    };
    let mut m = rested(40);
    m.word = say("Fixed. Should I also update the docs?");
    assert!(p.look(&m).await.is_some());
    assert!(!went(&m));
    m.word = say("I looked into it and wrote up what I found.");
    assert_eq!(p.look(&m).await, None);
}

#[tokio::test]
async fn what_would_be_lost_or_is_in_use_stays_however_old() {
    let p = Place::new("q-stays");
    go_by(
        &p,
        Rules {
            unchanged: true,
            ..IDLE
        },
    );
    type Change = fn(&mut Fake);
    let cases: [Change; 10] = [
        |m| m.fate.as_mut().unwrap().open = Some("its branch has #9 open".into()),
        |m| {
            // Unchanged here, while another machine pushed the branch.
            m.local.get_mut().unwrap().as_mut().unwrap().worked = false;
            m.fate = Ok(Fate {
                landed: Ok(vec![]),
                open: Some("its branch has #9 open".into()),
            })
        },
        |m| {
            // Made with git by a thread elsewhere, which asks you something.
            m.trees.get_mut().unwrap()[0].threads.clear();
            let mut maker = thread("a9", "Try it");
            maker.status = "needs_feedback".into();
            m.named_by = vec![maker]
        },
        |m| m.fate = Err("GitHub couldn't be asked".into()),
        |m| m.local.get_mut().unwrap().as_mut().unwrap().unpushed = true,
        |m| m.trees.get_mut().unwrap()[0].branch = "detached@c1".into(),
        |m| *m.local.get_mut().unwrap() = Err("it has uncommitted changes".into()),
        |m| m.busy = true,
        |m| m.holds.get_mut().unwrap().push(hold("a1", "draft")),
        |m| {
            m.holds.get_mut().unwrap().push(Hold {
                path: Some("/code/shop-worktrees/fix".into()),
                why: "note".into(),
                ..Hold::default()
            })
        },
    ];
    for (i, change) in cases.iter().enumerate() {
        let mut m = rested(90);
        change(&mut m);
        assert!(p.look(&m).await.is_some(), "case {i}");
        assert!(
            !m.did().iter().any(|d| d.starts_with("archive")),
            "case {i}"
        );
    }
}

#[tokio::test]
async fn a_thread_elsewhere_that_isnt_finished_keeps_an_old_one_only_if_it_waits_on_you() {
    for (reply, goes) in [
        ("🟠 Keep open: a render is running", true),
        ("🟠 Keep open: needs a login on the Mac", false),
        ("🟠 Keep open: a render is running\n\nShall I go on?", false),
    ] {
        let (p, mut m) = (Place::new("q-elsewhere"), rested(90));
        go_by(&p, IDLE);
        m.trees.get_mut().unwrap()[0].threads.clear();
        m.named_by = vec![thread("a9", "Try it")];
        m.word = Ok(Word {
            reply: reply.into(),
            ..Word::default()
        });
        assert_eq!(p.look(&m).await.is_none(), goes, "{reply}");
        assert_eq!(went(&m), goes, "{reply}");
    }
}

#[tokio::test]
async fn one_you_made_and_never_started_in_is_only_the_quiet_rules_to_take() {
    let p = Place::new("q-unused");
    let mut m = Fake::new();
    m.trees.get_mut().unwrap()[0].threads.clear();
    assert_eq!(p.look(&m).await.unwrap(), "no thread has worked in it");
    assert!(!went(&m));
    go_by(&p, UNCHANGED);
    let mut m = unchanged(2);
    m.trees.get_mut().unwrap()[0].threads.clear();
    assert_eq!(p.look(&m).await, None);
}

#[tokio::test]
async fn a_rule_turned_off_or_a_new_commit_halfway_stops_it() {
    let p = Place::new("q-half");
    let file = p.file();
    go_by(&p, IDLE);
    let m = rested(40).when("archive", move |_| {
        store::change(&file, |s| s.idle_days = None).unwrap();
    });
    assert_eq!(p.look(&m).await.unwrap(), "cleaning up was turned off");
    assert_eq!(m.archived(), 0);
    go_by(&p, IDLE);
    let m = rested(40).when("archive", |m| *m.local.lock().unwrap() = Ok(at("c2")));
    p.look(&m).await;
    assert!(!went(&m));
    assert_eq!(m.archived(), 0);
}

#[tokio::test]
async fn a_rule_that_takes_one_you_havent_seen_is_refused() {
    let p = Place::new("q-seen");
    let turn_on = |reviewed: &[&str]| {
        let seen: Vec<String> = reviewed.iter().map(|s| s.to_string()).collect();
        store::change(&p.file(), |s| s.go_by(IDLE, &seen, NOW)).unwrap()
    };
    assert!(turn_on(&[]).unwrap_err().contains("lately"));
    p.look(&rested(40)).await;
    let why = turn_on(&[]).unwrap_err();
    assert_eq!(why, "fix matches now too: look at the list again");
    assert!(store::read(&p.file()).unwrap().idle_days.is_none());
    turn_on(&["w1"]).unwrap();
    assert_eq!(store::read(&p.file()).unwrap().rules(), IDLE);
    // Turning things off needs no list, nor does one already due.
    turn_on(&[]).unwrap();
    store::change(&p.file(), |s| s.go_by(OFF, &[], NOW))
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn one_that_couldnt_be_judged_when_you_applied_waits_until_youve_seen_it() {
    let p = Place::new("q-unsure");
    let apply = |seen: &[String]| {
        store::change(&p.file(), |s| s.go_by(IDLE, seen, NOW))
            .unwrap()
            .unwrap()
    };
    let mut m = rested(40);
    let known = std::mem::replace(&mut m.fate, Err("GitHub couldn't be asked".into()));
    p.look(&m).await;
    apply(&[]);
    m.fate = known;
    let why = p.look(&m).await.unwrap();
    assert_eq!(why, "it wasn't on the list when you turned the rule on");
    let s = store::read(&p.file()).unwrap();
    assert_eq!(s.matches[0].held.as_deref(), Some(why.as_str()));
    // Applied again with it on the list, it goes.
    apply(&["w1".into()]);
    assert_eq!(p.look(&m).await, None);
}

#[tokio::test]
async fn a_list_from_long_ago_isnt_gone_by() {
    let p = Place::new("q-stale");
    p.look(&rested(2)).await;
    let later = NOW + 11 * 60_000;
    let ask = |rules| store::change(&p.file(), |s| s.go_by(rules, &[], later)).unwrap();
    assert!(ask(IDLE).unwrap_err().contains("lately"));
    // Turning things off, or waiting longer, is always fine.
    assert!(ask(OFF).is_ok());
    go_by(
        &p,
        Rules {
            unchanged: true,
            ..IDLE
        },
    );
    assert!(ask(Rules {
        idle_days: Some(20),
        ..IDLE
    })
    .is_err());
    assert!(ask(Rules {
        idle_days: Some(60),
        ..IDLE
    })
    .is_ok());
}

#[tokio::test]
async fn one_no_look_got_to_waits_until_youve_seen_it_however_many_go_first() {
    let p = Place::new("q-first");
    go_by(&p, UNCHANGED);
    // Each look ends with the first it removes, before the rest are judged.
    let mut m = unchanged(40);
    let trees = m.trees.get_mut().unwrap();
    for n in ["2", "3", "4"] {
        let mut t = trees[0].clone();
        (t.id, t.path) = (format!("w{n}"), format!("/code/shop-worktrees/{n}"));
        for a in &mut t.threads {
            a.id = format!("{}-{n}", a.id);
        }
        trees.push(t);
    }
    let left = |m: &Fake| {
        let trees = m.trees.lock().unwrap();
        trees.iter().map(|t| t.id.clone()).collect::<Vec<_>>()
    };
    p.look(&m).await;
    assert_eq!(left(&m), ["w2", "w3", "w4"]);
    assert_eq!(store::read(&p.file()).unwrap().unsure, ["w2", "w3", "w4"]);
    // You've seen w2 and w3 on a list, so they go; w4 was on none.
    let rules = Rules {
        unchanged: true,
        ..IDLE
    };
    let seen = ["w2".to_string(), "w3".to_string()];
    store::change(&p.file(), |s| s.go_by(rules, &seen, NOW))
        .unwrap()
        .unwrap();
    for _ in 0..4 {
        p.look(&m).await;
    }
    assert_eq!(left(&m), ["w4"]);
    let kept = store::read(&p.file()).unwrap().kept;
    assert_eq!(
        kept[0].why,
        "it wasn't on the list when you turned the rule on"
    );
}
