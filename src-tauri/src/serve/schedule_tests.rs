use super::*;
use serde_json::json;

/// 2026-12-14 is a Monday; `day` days on, at `h:m`.
fn at(day: u32, h: u32, m: u32) -> NaiveDateTime {
    chrono::NaiveDate::from_ymd_opt(2026, 12, 14 + day)
        .unwrap()
        .and_hms_opt(h, m, 0)
        .unwrap()
}

fn item(project: &str, thread: &str) -> Item {
    Item {
        project: project.into(),
        thread: thread.into(),
        agent: Some(format!("{project}-{thread}")),
        machine: None,
        said: None,
    }
}

fn held(agent: &str) -> Held {
    Held {
        agent: agent.into(),
        kind: Kind::Waiting,
        title: "garden · Sync config".into(),
        body: "Overwrite the old config?".into(),
        project: Some("p1".into()),
    }
}

/// A tick at `t` on the home, every held thread still so unless named in
/// `gone`, with one thread waiting and no top idea for a brief.
fn tick_at(s: &mut Schedule, p: &PushPrefs, t: NaiveDateTime, gone: &[&str]) -> Vec<Out> {
    tick_as(s, p, t, gone, Role::Home)
}

fn tick_as(
    s: &mut Schedule,
    p: &PushPrefs,
    t: NaiveDateTime,
    gone: &[&str],
    role: Role,
) -> Vec<Out> {
    let still = |h: &Held| !gone.contains(&h.agent.as_str());
    let parts = || (vec![item("tools", "Sync config")], None);
    s.tick(
        p,
        &Now {
            at: t,
            ms: 7,
            role,
            still: &still,
            brief_parts: &parts,
        },
    )
}

fn defaults() -> PushPrefs {
    PushPrefs::read(&json!({}))
}

#[test]
fn inside_quiet_hours_nothing_pushes_and_waiting_pushes_when_they_end_if_still_waiting() {
    let p = defaults();
    let home = Role::Home;
    // 22:00 to 08:00 by default: at 23:10 a thread waiting on you is held.
    assert_eq!(
        route(&p, at(0, 23, 10), Kind::Waiting, home, false),
        Route::Hold
    );
    assert_eq!(
        route(&p, at(0, 23, 10), Kind::Stopped, home, false),
        Route::Hold
    );
    assert_eq!(
        route(&p, at(0, 23, 10), Kind::Finished, home, false),
        Route::Gather
    );
    // Even the assistant's reply waits for the morning.
    assert_eq!(
        route(&p, at(1, 7, 0), Kind::Finished, home, true),
        Route::Hold
    );
    let mut s = Schedule::default();
    s.hold(held("a1"));
    s.hold(held("a2"));
    // Answered on the Mac at 3:00, then waiting again: held once.
    s.hold(held("a2"));
    s.gather(item("blog", "Draft post"));
    for t in [at(0, 23, 30), at(1, 2, 0), at(1, 7, 59)] {
        assert_eq!(tick_at(&mut s, &p, t, &[]), vec![], "at {t}");
    }
    // 08:00 ends them: a1 still waits and is pushed; a2 was answered.
    assert_eq!(
        tick_at(&mut s, &p, at(1, 8, 0), &["a2"]),
        vec![Out::Held(held("a1"))]
    );
    assert_eq!(tick_at(&mut s, &p, at(1, 8, 1), &[]), vec![]);
    // The finished thread waits for the check-in.
    assert_eq!(s.gathered, vec![item("blog", "Draft post")]);
}

#[test]
fn outside_quiet_hours_waiting_pushes_at_once_and_finished_waits_for_the_check_in() {
    let p = defaults();
    let ten = at(0, 10, 0);
    assert_eq!(route(&p, ten, Kind::Waiting, Role::Home, false), Route::Now);
    assert_eq!(route(&p, ten, Kind::Stopped, Role::Home, false), Route::Now);
    assert_eq!(
        route(&p, ten, Kind::Finished, Role::Home, false),
        Route::Gather
    );
    // The assistant's reply is a text: at once.
    assert_eq!(route(&p, ten, Kind::Finished, Role::Home, true), Route::Now);
    let mut s = Schedule::default();
    for (p, t) in [
        ("blog", "Draft post"),
        ("plantwise", "Fix sync"),
        ("plantwise", "Add tests"),
    ] {
        s.gather(item(p, t));
    }
    // The same thread finishing twice is listed once.
    s.gather(item("blog", "Draft post"));
    assert_eq!(tick_at(&mut s, &p, at(0, 11, 59), &[]), vec![]);
    let out = tick_at(&mut s, &p, at(0, 12, 0), &[]);
    let Out::CheckIn(items) = &out[0] else {
        panic!("{out:?}")
    };
    assert_eq!(out.len(), 1);
    assert_eq!(check_in_title(items), "3 finished: plantwise ×2, blog");
    assert_eq!(check_in_body(items), "Fix sync · Add tests · Draft post");
    // Once per check-in time.
    assert_eq!(tick_at(&mut s, &p, at(0, 12, 0), &[]), vec![]);
    assert_eq!(tick_at(&mut s, &p, at(0, 14, 0), &[]), vec![]);
}

#[test]
fn a_check_in_with_nothing_finished_is_skipped() {
    let p = defaults();
    let mut s = Schedule::default();
    assert_eq!(tick_at(&mut s, &p, at(0, 17, 0), &[]), vec![]);
    assert_eq!(s.last_check_in.as_deref(), Some("2026-12-14 17:00"));
    // Something finishing after it waits for the next one, tomorrow at noon.
    s.gather(item("blog", "Draft post"));
    assert_eq!(tick_at(&mut s, &p, at(0, 17, 30), &[]), vec![]);
    assert_eq!(tick_at(&mut s, &p, at(1, 11, 0), &[]), vec![]);
    assert_eq!(
        tick_at(&mut s, &p, at(1, 12, 0), &[]),
        vec![Out::CheckIn(vec![item("blog", "Draft post")])]
    );
    // None set: nothing is ever sent.
    let none = PushPrefs::read(&json!({ "checkIns": [] }));
    s.gather(item("blog", "Draft post"));
    assert_eq!(tick_at(&mut s, &none, at(1, 17, 0), &[]), vec![]);
}

#[test]
fn a_check_in_time_in_the_quiet_hours_rolls_into_the_next() {
    let p = PushPrefs::read(&json!({ "checkIns": ["07:00", "12:00"] }));
    let mut s = Schedule::default();
    s.gather(item("blog", "Draft post"));
    assert_eq!(tick_at(&mut s, &p, at(0, 7, 0), &[]), vec![]);
    // Quiet ends at 08:00: the 07:00 one has passed, and what it held stays.
    assert_eq!(tick_at(&mut s, &p, at(0, 8, 0), &[]), vec![]);
    assert_eq!(
        tick_at(&mut s, &p, at(0, 12, 0), &[]),
        vec![Out::CheckIn(vec![item("blog", "Draft post")])]
    );
}

#[test]
fn only_the_home_sends_check_ins_and_a_machine_that_knows_it_leaves_finished_to_it() {
    let p = defaults();
    let ten = at(0, 10, 0);
    let knows = Role::Away { home_known: true };
    let alone = Role::Away { home_known: false };
    assert_eq!(route(&p, ten, Kind::Finished, knows, false), Route::Drop);
    assert_eq!(route(&p, ten, Kind::Waiting, knows, false), Route::Now);
    // Knowing no home, it pushes finished threads at once, as before S98.
    assert_eq!(route(&p, ten, Kind::Finished, alone, false), Route::Now);
    assert_eq!(
        route(&p, at(0, 23, 0), Kind::Finished, alone, false),
        Route::Hold
    );
    // Finished set to push at once: at once, on any machine.
    let now = PushPrefs::read(&json!({ "pushFinished": true }));
    assert_eq!(route(&now, ten, Kind::Finished, knows, false), Route::Now);
    assert_eq!(
        route(&now, ten, Kind::Finished, Role::Home, false),
        Route::Now
    );
    // Waiting turned off: never at once.
    let off = PushPrefs::read(&json!({ "pushWaiting": false }));
    assert_eq!(
        route(&off, ten, Kind::Waiting, Role::Home, false),
        Route::Drop
    );
    let mut s = Schedule::default();
    s.gather(item("blog", "Draft post"));
    assert_eq!(tick_as(&mut s, &p, at(0, 12, 0), &[], knows), vec![]);
    let briefed = PushPrefs::read(&json!({ "briefOn": true }));
    assert_eq!(tick_as(&mut s, &briefed, at(1, 8, 30), &[], knows), vec![]);
    assert_eq!(s.last_brief, None);
}

fn brief_of(out: &[Out]) -> Option<&Brief> {
    out.iter().find_map(|o| match o {
        Out::Brief(b) => Some(b),
        _ => None,
    })
}

#[test]
fn exactly_one_brief_a_day_after_quiet_hours() {
    let p = PushPrefs::read(&json!({ "briefOn": true }));
    let mut s = Schedule::default();
    s.gather(item("blog", "Draft post"));
    assert_eq!(tick_at(&mut s, &p, at(1, 8, 0), &[]), vec![]);
    assert_eq!(tick_at(&mut s, &p, at(1, 8, 29), &[]), vec![]);
    let out = tick_at(&mut s, &p, at(1, 8, 30), &[]);
    assert_eq!(
        out,
        vec![Out::Brief(Brief {
            day: "2026-12-15".into(),
            at: 7,
            finished: vec![item("blog", "Draft post")],
            waiting: vec![item("tools", "Sync config")],
            top: None,
            failed: vec![],
        })]
    );
    assert_eq!(
        brief_words(brief_of(&out).unwrap()),
        (
            "Morning: 1 finished overnight · 1 waits on you".to_string(),
            "Finished: blog. Waiting: tools.".to_string()
        )
    );
    // Not again that day, nor after a restart (the schedule read back).
    for t in [at(1, 8, 31), at(1, 9, 0), at(1, 12, 0)] {
        assert_eq!(brief_of(&tick_at(&mut s, &p, t, &[])), None, "at {t}");
    }
    let kept: Schedule = serde_json::from_str(&serde_json::to_string(&s).unwrap()).unwrap();
    let mut s = kept;
    assert_eq!(brief_of(&tick_at(&mut s, &p, at(1, 9, 30), &[])), None);
    // The next morning, once more.
    assert!(brief_of(&tick_at(&mut s, &p, at(2, 8, 30), &[])).is_some());
    assert_eq!(s.brief.as_ref().unwrap().day, "2026-12-16");
}

#[test]
fn a_brief_set_inside_quiet_hours_goes_when_they_end() {
    let p = PushPrefs::read(&json!({ "briefOn": true, "briefAt": "07:00" }));
    let mut s = Schedule::default();
    assert_eq!(tick_at(&mut s, &p, at(1, 7, 0), &[]), vec![]);
    assert_eq!(tick_at(&mut s, &p, at(1, 7, 59), &[]), vec![]);
    let out = tick_at(&mut s, &p, at(1, 8, 0), &[]);
    assert_eq!(brief_of(&out).unwrap().finished, vec![]);
    assert_eq!(
        brief_words(brief_of(&out).unwrap()).0,
        "Morning: 1 waits on you"
    );
    assert_eq!(brief_of(&tick_at(&mut s, &p, at(1, 8, 1), &[])), None);
}

#[test]
fn no_brief_when_off_or_hours_late() {
    let mut s = Schedule::default();
    assert_eq!(tick_at(&mut s, &defaults(), at(1, 8, 30), &[]), vec![]);
    // The serve came back at noon: too late for a morning brief.
    let p = PushPrefs::read(&json!({ "briefOn": true }));
    assert_eq!(brief_of(&tick_at(&mut s, &p, at(1, 11, 31), &[])), None);
    assert_eq!(s.last_brief, None);
}

#[test]
fn quiet_hours_read_as_the_desktop_reads_them() {
    let p = PushPrefs::read(&json!({ "quietFrom": "22:00", "quietTo": "8:00" }));
    assert!(p.quiet(at(0, 23, 0)));
    assert!(p.quiet(at(1, 7, 59)));
    assert!(!p.quiet(at(1, 8, 0)));
    assert!(!p.quiet(at(0, 12, 0)));
    let day = PushPrefs::read(&json!({ "quietFrom": "09:30", "quietTo": "17:00" }));
    assert!(day.quiet(at(0, 9, 30)));
    assert!(!day.quiet(at(0, 17, 0)));
    // On by default, 22:00 to 08:00; off when turned off or from and to agree.
    assert!(defaults().quiet(at(0, 23, 0)));
    assert!(!PushPrefs::read(&json!({ "quietHours": false })).quiet(at(0, 23, 0)));
    assert!(
        !PushPrefs::read(&json!({ "quietFrom": "22:00", "quietTo": "22:00" })).quiet(at(0, 22, 0))
    );
    // A malformed time is its default.
    assert!(PushPrefs::read(&json!({ "quietFrom": "22h" })).quiet(at(0, 23, 0)));
}

#[test]
fn quiet_days_are_the_nights_they_start_on() {
    // Sunday to Thursday nights: a lie-in on Saturday and Sunday mornings.
    let p = PushPrefs::read(&json!({ "quietDays": [0, 1, 2, 3, 4] }));
    let friday = 4;
    assert!(p.quiet(at(friday - 1, 23, 0)), "Thursday night");
    assert!(
        p.quiet(at(friday, 7, 0)),
        "Friday morning, Thursday's night"
    );
    assert!(!p.quiet(at(friday, 23, 0)), "Friday night");
    assert!(!p.quiet(at(friday + 1, 7, 0)), "Saturday morning");
    assert!(p.quiet(at(friday + 2, 23, 0)), "Sunday night");
    assert!(p.quiet(at(friday + 3, 7, 0)), "Monday morning");
}

#[test]
fn a_thread_that_finished_on_a_question_is_told_once_as_waiting() {
    let mut s = Schedule::default();
    s.gather(item("tools", "Sync config"));
    s.gather(item("blog", "Draft post"));
    let p = PushPrefs::read(&json!({ "briefOn": true }));
    let out = tick_at(&mut s, &p, at(1, 8, 30), &[]);
    let b = brief_of(&out).expect("a brief at 08:30");
    assert_eq!(b.finished, vec![item("blog", "Draft post")]);
    assert_eq!(b.waiting, vec![item("tools", "Sync config")]);
}
