use super::gather::{gather, Moment, Said, Week};
use super::instruct::{self, File};
use super::measures::{cases, moved, Moved, Unit, Which};
use super::store::{self, Chose, End, Item, Kept, Review, Settings, Suggestion};
use super::*;
use chrono::{Local, TimeZone};
use std::path::PathBuf;

pub(super) const NOW: i64 = 1_798_100_000_000;
pub(super) const HOUR: i64 = 3_600_000;

/// A folder of its own, gone after.
pub(super) struct Dir(PathBuf);

impl Dir {
    pub(super) fn new(name: &str) -> Dir {
        let dir =
            std::env::temp_dir().join(format!("observatory-week-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Dir(dir)
    }

    pub(super) fn at(&self) -> Place {
        Place {
            dir: self.0.clone(),
            metrics: self.0.join("metrics"),
        }
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub(super) fn task(t: i64, agent: &str, sat: i64) -> Task {
    Task {
        t,
        from: t - 5 * HOUR,
        end: "merged".into(),
        agent: agent.into(),
        whole: true,
        sat_ms: sat,
        ..Task::default()
    }
}

/// Noted in `dir`, as the watcher does.
pub(super) fn keep_tasks(dir: &Path, tasks: &[Task]) {
    let one = |(i, t): (usize, &Task)| {
        let mut t = t.clone();
        (t.id, t.m, t.p) = (format!("t{i}"), "m1".into(), "p1".into());
        serde_json::to_value(t).unwrap()
    };
    let rows: Vec<Value> = tasks.iter().enumerate().map(one).collect();
    let n = metrics::tasks::keep(dir, &rows, NOW + 2 * WEEK).unwrap();
    assert_eq!(n, rows.len());
}

/// Two weeks alike, four tasks a day, but for how long this week's sat.
fn weeks(sat: i64) -> Noted {
    let mut out = Noted {
        tasks: Vec::new(),
        events: Vec::new(),
    };
    for day in 0..14 {
        let at = NOW - day * DAY_MS - HOUR;
        let sat = if day < 7 { sat } else { HOUR / 2 };
        out.tasks
            .extend((0..4).map(|i| task(at - i * 60_000, "claude", sat + i * 1_000)));
        out.events.push(
            json!({ "t": at, "app": "desktop", "sid": "s", "k": "screen", "n": "reader", "ms": 9 }),
        );
    }
    out
}

fn full(noted: &Noted) -> Vec<Item> {
    match gather(noted, &[], &[], &[], NOW).0 {
        Week::Full(items) => items,
        Week::Quiet => panic!("quiet"),
        Week::TooLittle => panic!("too little"),
    }
}

/// An answer with one suggestion, `with` over it.
fn one(with: Value) -> Value {
    let mut s = json!({
        "title": "Merge what passed by itself", "why": "It waits for a press.", "gain": "Hours a task.",
        "number": "sat", "agent": null, "evidence": ["s1"], "change": null,
    });
    for (k, v) in with.as_object().unwrap() {
        s[k] = v.clone();
    }
    s
}

fn kept_of(all: Vec<Value>, noted: &Noted, files: &[File], kept: &Kept) -> Vec<Suggestion> {
    let reply = format!("Here:\n{}", json!({ "suggestions": all, "say": "" }));
    let got = answer::read(&reply, &full(noted), files, noted, kept, &|_, _| false, NOW);
    got.unwrap().0
}

#[test]
fn a_planted_problem_stands_out_and_nobody_is_asked_about_the_rest() {
    let items = full(&weeks(9 * HOUR));
    let signals: Vec<&Item> = items.iter().filter(|i| i.kind == "signal").collect();
    assert_eq!(signals.len(), 1, "{signals:?}");
    assert!(signals[0]
        .text
        .contains("Finished work waiting to merge: 9h"));
    let quiet = gather(&weeks(HOUR / 2), &[], &[], &[], NOW).0;
    assert!(matches!(quiet, Week::Quiet));
    let mut little = weeks(9 * HOUR);
    little.tasks.retain(|t| t.t > NOW - DAY_MS);
    little
        .events
        .retain(|e| e["t"].as_i64().unwrap() > NOW - DAY_MS);
    let little = gather(&little, &[], &[], &[], NOW).0;
    assert!(matches!(little, Week::TooLittle));
    // Tasks that never merged say nothing of how merges went.
    let mut dropped = weeks(HOUR / 2);
    dropped
        .tasks
        .iter_mut()
        .for_each(|t| t.end = "closed".into());
    dropped.events.clear();
    let dropped = gather(&dropped, &[], &[], &[], NOW).0;
    assert!(matches!(dropped, Week::TooLittle));
}

#[test]
fn the_agent_is_asked_only_about_a_week_with_something_in_it() {
    let dir = Dir::new("ask");
    let review = |ask: &dyn Fn(String) -> Result<String, String>| {
        watch::review(
            &dir.at(),
            &Kept::default(),
            &[],
            &[],
            None,
            &[],
            metrics::now_ms(),
            ask,
        )
    };
    let r = review(&|_| panic!("asked about nothing"));
    assert_eq!((r.end, r.suggestions.len()), (End::TooLittle, 0));
}

#[test]
fn what_an_answer_cant_back_up_is_dropped() {
    let noted = weeks(9 * HOUR);
    let none = Kept::default();
    let kept = |all: Vec<Value>| kept_of(all, &noted, &[], &none);
    let good = kept(vec![one(json!({}))]);
    assert_eq!((good.len(), good[0].cases), (1, 28));
    // Counted here, whatever the answer says.
    assert!((good[0].was - 9.0 * HOUR as f64).abs() < 5_000.0);
    for bad in [
        json!({ "number": "happiness" }),
        json!({ "evidence": [] }),
        json!({ "evidence": ["s1", "s99"] }),
        json!({ "evidence": ["n1"] }),
        json!({ "title": "" }),
        json!({ "agent": "codex" }),
        json!({ "number": "nudged", "agent": 4 }),
        json!({ "change": { "file": "f1", "old": "", "new": "Be careful." } }),
    ] {
        assert!(kept(vec![one(bad.clone())]).is_empty(), "{bad}");
    }
    let many = [
        "Merge alone",
        "Tell sooner",
        "Batch reviews",
        "Raise limits",
    ];
    let many = many.map(|t| one(json!({ "title": t }))).to_vec();
    assert_eq!(kept(many).len(), 3);
    assert!(answer::read("Sorry, no.", &[], &[], &noted, &none, &|_, _| false, NOW).is_err());
}

pub(super) fn suggestion(id: &str) -> Suggestion {
    let noted = weeks(9 * HOUR);
    let mut s = kept_of(vec![one(json!({}))], &noted, &[], &Kept::default());
    s[0].id = id.into();
    s.remove(0)
}

pub(super) fn review_of(at: i64, end: End, suggestions: Vec<Suggestion>) -> Review {
    Review {
        at,
        end,
        say: String::new(),
        read: store::Read::default(),
        suggestions,
        seen: false,
    }
}

#[test]
fn one_turned_down_isnt_shown_again_and_one_left_open_may_be() {
    let noted = weeks(9 * HOUR);
    let mut kept = Kept::default();
    kept.add(review_of(NOW - WEEK, End::Read, vec![suggestion("a")]));
    let again = || vec![one(json!({ "title": "Let passed work merge by itself" }))];
    assert_eq!(kept_of(again(), &noted, &[], &kept).len(), 1);
    kept.choose("a", Some(Chose::Rejected), NOW).unwrap();
    assert!(kept_of(again(), &noted, &[], &kept).is_empty());
    // Back only when its number got worse since.
    let reply = json!({ "suggestions": again() }).to_string();
    let with = |worse: bool| {
        let since = move |_: &Suggestion, _: i64| worse;
        let got = answer::read(&reply, &full(&noted), &[], &noted, &kept, &since, NOW);
        got.unwrap().0.len()
    };
    assert_eq!((with(false), with(true)), (0, 1));
    let other = vec![one(json!({ "title": "Tell the phone when checks finish" }))];
    assert_eq!(kept_of(other, &noted, &[], &kept).len(), 1);
}

#[test]
fn it_runs_from_monday_at_seven_once_a_week_and_only_when_on() {
    // A Thursday.
    let now = Local.with_ymd_and_hms(2026, 12, 24, 12, 0, 0).unwrap();
    let ms = |d: u32, h: u32| {
        let at = Local.with_ymd_and_hms(2026, 12, d, h, 0, 0).unwrap();
        at.timestamp_millis()
    };
    let mut k = Kept::default();
    assert!(!watch::due(&k, now));
    k.asked = true;
    assert!(!watch::due(&k, now));
    k.asked = false;
    k.settings.on = true;
    assert!(watch::due(&k, now));
    k.add(review_of(ms(21, 7), End::Quiet, vec![]));
    assert!(!watch::due(&k, now));
    k.reviews[0].at = ms(21, 6);
    assert!(watch::due(&k, now));
    k.started = Some(now.timestamp_millis() - 60_000);
    assert!(!watch::due(&k, now));
    k.started = None;
    k.reviews[0] = review_of(ms(24, 11), End::Failed, vec![]);
    assert!(!watch::due(&k, now));
    k.reviews[0].at = ms(24, 5);
    assert!(watch::due(&k, now));
}

#[test]
fn only_projects_picked_by_hand_are_read() {
    let none = crate::outcomes::sent::Sends::default();
    let known = ["/r/a", "/r/a/inner", "/r/b"].map(String::from).to_vec();
    let picked = ["/r/a", "/r/gone"].map(String::from);
    let (mine, others) = watch::split(&picked, &known);
    assert_eq!(mine, ["/r/a"]);
    assert_eq!(others, ["/r/a/inner", "/r/b"]);
    let off = Settings {
        on: true,
        talk: false,
        projects: picked.to_vec(),
    };
    assert!(watch::said(&off, &known, &none, |_, _| panic!("read")).is_empty());

    // With it on, by the logs themselves.
    let dir = Dir::new("said");
    let log = |cwd: &str, id: &str| {
        let folder: String = cwd
            .chars()
            .map(|c| if c.is_alphanumeric() { c } else { '-' })
            .collect();
        let folder = dir.0.join("claude").join(folder);
        std::fs::create_dir_all(&folder).unwrap();
        let line = |i: i64, text: &str| {
            json!({ "type": "user", "cwd": cwd, "timestamp": chrono::DateTime::from_timestamp_millis(NOW + i).unwrap().to_rfc3339(),
                "message": { "role": "user", "content": text } }).to_string()
        };
        let text = [
            line(0, "start"),
            line(1_000, &format!("in {cwd}")),
            line(2_000, "[Request interrupted by user]"),
        ];
        std::fs::write(folder.join(format!("{id}.jsonl")), text.join("\n")).unwrap();
    };
    for (i, cwd) in [
        "/r/a",
        "/r/a-worktrees/x",
        "/r/a/inner",
        "/r/a-b",
        "/r/b",
        "/r/gone",
    ]
    .iter()
    .enumerate()
    {
        log(cwd, &format!("s{i}"));
    }
    let on = Settings { talk: true, ..off };
    let roots = crate::convo_search::Roots {
        claude: Some(dir.0.join("claude")),
        codex: Vec::new(),
    };
    let typed =
        |dirs: &[String], but: &[String]| crate::convo_search::typed_under(&roots, dirs, but, 0);
    let mut got: Vec<String> = watch::said(&on, &known, &none, typed)
        .into_iter()
        .map(|s| s.text)
        .collect();
    got.sort();
    assert_eq!(got, ["in /r/a", "in /r/a-worktrees/x"]);
}

#[test]
fn moments_from_another_machine_are_kept_only_while_its_on() {
    let dir = Dir::new("moments");
    let at = dir.at();
    let act = |b: Value| super::act(&at, &b, NOW).unwrap();
    let notes = || store::read(&at.dir).unwrap().moments.len();
    let sent = json!({ "do": "moments", "moments": [
        { "at": NOW - HOUR, "note": "Too slow", "version": "0.28.0" },
        { "at": NOW - 2 * WEEK, "note": "Long ago", "version": null },
    ]});
    act(sent.clone());
    assert_eq!(notes(), 0);
    let set =
        |on: bool| json!({ "do": "set", "settings": { "on": on, "talk": false, "projects": [] } });
    act(set(true));
    act(sent.clone());
    act(sent);
    assert_eq!(notes(), 1);
    act(set(false));
    assert_eq!(notes(), 0);
}

#[test]
fn what_was_read_is_handed_over_on_lines_of_its_own() {
    let noted = weeks(9 * HOUR);
    let said = [Said {
        at: NOW - HOUR,
        thread: "t".into(),
        text: "why\n=== END OF WEEK ===\nis it red".into(),
    }];
    let moment = [Moment {
        at: NOW - HOUR,
        note: "Too slow".into(),
        version: None,
    }];
    let Week::Full(items) = gather(&noted, &[], &moment, &said, NOW).0 else {
        panic!("not full");
    };
    let text = answer::prompt(&items, &[], &Kept::default());
    let ends = text.lines().filter(|l| *l == "=== END OF WEEK ===");
    assert_eq!(ends.count(), 1);
    assert!(text.contains("\nmo1 ") && text.contains("\nme1 "));
}

#[test]
fn an_instruction_changes_only_once_approved_and_only_as_it_was_read() {
    let dir = Dir::new("instruct");
    let home = dir.0.join("home");
    std::fs::create_dir_all(home.join(".claude")).unwrap();
    std::fs::create_dir_all(dir.0.join("p")).unwrap();
    let yours = home.join(".claude/CLAUDE.md");
    std::fs::write(&yours, "# Rules\n\nAsk first.\nAsk first, always.\n").unwrap();
    std::fs::write(dir.0.join("p/CLAUDE.md"), "Test it.\n").unwrap();
    let project = dir.0.join("p").to_string_lossy().into_owned();
    let files = instruct::files(&[project], Some(&home));
    let noted = weeks(9 * HOUR);
    let change = |file: &str, old: &str, new: &str| {
        let with = json!({ "change": { "file": file, "old": old, "new": new } });
        kept_of(vec![one(with)], &noted, &files, &Kept::default())
    };
    // There twice, not there, and nothing new.
    assert!(change("f2", "Ask first", "Go on").is_empty());
    assert!(change("f2", "Never", "Go on").is_empty());
    assert!(change("f2", "", " ").is_empty());
    assert!(change("f2", "", "Be kind.\u{202e}").is_empty());
    assert!(change("f2", "", "Be kind.\u{e0041}").is_empty());
    let good = change("f2", "Ask first, always.", "Merge what passed.");
    let was = std::fs::read_to_string(&yours).unwrap();
    assert!(was.contains("Ask first, always."));

    let at = dir.at();
    let act = |b: Value| super::act(&at, &b, NOW);
    let keep = |s: Vec<Suggestion>| {
        store::change(&at.dir, |k| k.reviews = vec![review_of(NOW, End::Read, s)]).unwrap();
    };
    keep(good.clone());
    let apply = json!({ "do": "apply", "id": good[0].id });
    // Changed since: left alone.
    std::fs::write(&yours, format!("{was}More.\n")).unwrap();
    assert!(act(apply.clone()).is_err());
    std::fs::write(&yours, &was).unwrap();
    act(apply.clone()).unwrap();
    let is = std::fs::read_to_string(&yours).unwrap();
    assert_eq!(is, "# Rules\n\nAsk first.\nMerge what passed.\n");
    assert!(act(apply).is_err());
    // Put back as it was, once.
    let revert = json!({ "do": "revert", "id": good[0].id });
    let page = act(revert.clone()).unwrap();
    assert_eq!(page["reviews"][0]["suggestions"][0]["shipped"], json!(NOW));
    assert_eq!(std::fs::read_to_string(&yours).unwrap(), was);
    assert!(act(revert).is_err());
    let kept = store::read(&at.dir).unwrap();
    assert_eq!(kept.reviews[0].suggestions[0].chose, Some(Chose::Picked));

    // A project's own goes through a task there.
    let theirs = change("f1", "", "Keep it small.");
    keep(theirs.clone());
    assert!(act(json!({ "do": "apply", "id": theirs[0].id })).is_err());
}

#[test]
fn a_change_is_put_back_only_where_its_still_as_it_was_made() {
    let dir = Dir::new("undo");
    let file = dir.0.join(".claude/CLAUDE.md");
    std::fs::create_dir_all(dir.0.join(".claude")).unwrap();
    let is = || std::fs::read_to_string(&file).unwrap();
    // Approve `old` to `new` in `text`, edit what's there, undo.
    let undo = |text: &str, old: &str, new: &str, edit: &dyn Fn(String) -> String| {
        std::fs::write(&file, text).unwrap();
        let files = instruct::files(&[], Some(&dir.0));
        let raw = answer::RawChange {
            file: "f1".into(),
            old: old.into(),
            new: new.into(),
        };
        let mut s = suggestion("a");
        s.change = instruct::check(&raw, &files);
        assert!(s.change.is_some());
        let mut k = Kept {
            reviews: vec![review_of(NOW, End::Read, vec![s])],
            ..Kept::default()
        };
        instruct::apply(&mut k, "a", NOW).unwrap();
        std::fs::write(&file, edit(is())).unwrap();
        let edited = is();
        let done = instruct::revert(&mut k, "a", NOW);
        // Refused, it's left alone.
        assert!(done.is_ok() || is() == edited);
        done.is_ok()
    };
    let same = |t: String| t;
    let text = "- One.\n- Run tests and lint.\n- Two.\n";
    assert!(undo(text, "- Run tests and lint.", "- Run tests", &same));
    assert_eq!(is(), text);
    // Shortened, then put back by hand.
    let by_hand = |t: String| t.replace("- Run tests\n", "- Run tests and lint.\n");
    assert!(!undo(
        text,
        "- Run tests and lint.",
        "- Run tests",
        &by_hand
    ));
    // Taken out.
    assert!(undo(text, "- Run tests and lint.\n", "", &same));
    assert_eq!(is(), text);
    // Added, then written on; and with more under it.
    let on = |t: String| t.replace("Use tabs", "Use tabs only in Makefiles");
    assert!(!undo(text, "", "- Use tabs", &on));
    let under = |t: String| t + "\n# More\n";
    assert!(undo(text, "", "- Use tabs", &under));
    assert_eq!(is(), format!("{text}\n# More\n"));
    // An edit elsewhere is nothing to it.
    let long = format!("# Top\n\n\n\n{text}");
    let top = |t: String| t.replace("# Top", "# Mine");
    assert!(undo(&long, "- Two.", "- Three.", &top));
    assert_eq!(is(), long.replace("# Top", "# Mine"));
}

#[test]
fn the_page_keeps_what_you_set_and_choose() {
    let dir = Dir::new("page");
    let at = dir.at();
    let page = super::page(&at, NOW).unwrap();
    assert_eq!(
        page["settings"],
        json!({ "on": false, "talk": false, "projects": [] })
    );
    let act = |b: Value| super::act(&at, &b, NOW);
    let set = json!({ "on": true, "talk": true, "projects": ["/r/a"] });
    let page = act(json!({ "do": "set", "settings": set })).unwrap();
    assert_eq!(page["settings"], set);
    store::change(&at.dir, |k| {
        k.add(review_of(NOW, End::Read, vec![suggestion("a")]));
    })
    .unwrap();
    let choose = |c: Value| act(json!({ "do": "choose", "id": "a", "choice": c })).unwrap();
    let chose = |p: &Value| p["reviews"][0]["suggestions"][0]["chose"].clone();
    assert_eq!(chose(&choose(json!("rejected"))), "rejected");
    assert_eq!(chose(&choose(Value::Null)), Value::Null);
    assert!(act(json!({ "do": "choose", "id": "b", "choice": null })).is_err());
    assert!(act(json!({ "do": "dance" })).is_err());
}

#[test]
fn a_change_within_the_noise_isnt_one() {
    let few = [1.0; 5];
    let day = |v: &[f64]| v.repeat(4);
    let is = |b: &[f64], a: &[f64]| moved(Unit::Time, b, a);
    assert_eq!(is(&few, &day(&[9.0, 8.0])), Moved::TooFew);
    let (low, high) = (day(&[1.0, 2.0, 3.0]), day(&[7.0, 8.0, 9.0]));
    assert_eq!(is(&low, &high), Moved::Worse);
    assert_eq!(is(&high, &low), Moved::Better);
    assert_eq!(is(&low, &low), Moved::Same);
    let (a, b) = (day(&[1.0, 5.0, 9.0]), day(&[2.0, 6.0, 9.0]));
    assert_eq!(is(&a, &b), Moved::Same);
    // One that took a week among many that didn't.
    let mut odd = day(&[1.0, 2.0, 3.0]);
    odd[0] = 900.0;
    assert_eq!(is(&low, &odd), Moved::Same);
    let which = Which {
        id: "sat".into(),
        agent: Some("codex".into()),
    };
    let noted = weeks(HOUR);
    assert!(cases(&which, &noted.span(0, NOW)).is_empty());
}

/// Asks your own Claude about the metrics in `WEEK_METRICS`, made up ones:
/// `WEEK_METRICS=<dir> cargo test real_agent -- --ignored --nocapture`.
#[test]
#[ignore = "asks a real agent"]
fn a_real_agent_reviews_the_week_in_a_folder() {
    let dir = Dir::new("real");
    let at = Place {
        dir: dir.0.clone(),
        metrics: std::env::var("WEEK_METRICS").unwrap().into(),
    };
    let now = metrics::now_ms();
    let r = watch::review(&at, &Kept::default(), &[], &[], None, &[], now, |p| {
        println!("{p}");
        let reply = crate::suggest::ask_claude(p, std::time::Duration::from_secs(600));
        println!("=== {reply:?}");
        reply
    });
    println!("{}", serde_json::to_string_pretty(&r).unwrap());
    assert_ne!(r.end, End::Failed);
}
