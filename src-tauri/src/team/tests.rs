use super::cli::{parse, Ask};
use super::desk::Desk;
use super::plan::{acts, held, Act, Mark, Now};
use super::store::{Kind, Link, Message, Store};
use super::{brief, skill, view, Person};
use std::collections::HashMap;
use std::path::PathBuf;

const T: i64 = 1_800_000_000_000;

/// A folder of its own, gone when the test ends.
struct Temp(PathBuf);

impl Temp {
    fn new(name: &str) -> Temp {
        let dir = std::env::temp_dir().join(format!("obs-team-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Temp(dir)
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn person(id: &str, kind: &str, project: &str) -> Person {
    Person {
        id: id.into(),
        name: format!("Thread {id}"),
        kind: kind.into(),
        status: "finished".into(),
        begun: true,
        alive: true,
        changed_at: T - 60_000,
        project: project.into(),
        project_id: project.into(),
        branch: "main".into(),
        main: true,
        ..Person::default()
    }
}

fn crew() -> Vec<Person> {
    vec![
        person("ann", "claude", "shop"),
        person("cod", "codex", "shop"),
        person("pip", "pi", "shop"),
        person("far", "codex", "blog"),
    ]
}

fn desk<'a>(store: &'a Store, people: &'a [Person], me: &str) -> Desk<'a> {
    Desk {
        store,
        people,
        me: people.iter().find(|p| p.id == me).unwrap(),
        guard: &|_| Ok(()),
        known: true,
        cmd: "obs",
        at: T,
    }
}

fn words(s: &str) -> Vec<String> {
    s.split(' ').map(String::from).collect()
}

// ---- the command ----

#[test]
fn a_start_reads_its_flags_and_its_task() {
    assert_eq!(
        parse(&words(
            "start --kind opencode --worktree=fix review the diff"
        ))
        .unwrap(),
        Ask::Start {
            kind: "open_code".into(),
            worktree: Some("fix".into()),
            base: None,
            model: None,
            effort: None,
            task: "review the diff".into(),
        }
    );
    // Grok's turns have no end nebula hears, so it could never be told of mail.
    assert_eq!(
        parse(&words("start --kind grok hi")).unwrap_err(),
        "--kind is claude, codex, cursor, pi or opencode, not grok."
    );
    assert!(parse(&words("start do it"))
        .unwrap_err()
        .starts_with("Which agent?"));
    assert!(parse(&words("start --kind codex --base x do it")).is_err());
}

#[test]
fn a_message_keeps_words_that_look_like_flags() {
    assert_eq!(
        parse(&words("send cod --verbose a=b breaks")).unwrap(),
        Ask::Send {
            to: "cod".into(),
            body: "--verbose a=b breaks".into()
        }
    );
    assert_eq!(
        parse(&words("send cod -- --wait 5")).unwrap(),
        Ask::Send {
            to: "cod".into(),
            body: "--wait 5".into()
        }
    );
}

#[test]
fn a_wait_is_seconds_and_at_most_two_minutes() {
    assert_eq!(
        parse(&words("check --wait 99999")).unwrap(),
        Ask::Check { wait: Some(120) }
    );
    assert!(parse(&words("check --wait soon")).is_err());
    assert!(parse(&words("done --wait 5 all good")).is_err());
}

#[test]
fn a_reply_takes_the_number_as_check_prints_it() {
    assert_eq!(
        parse(&words("reply [12] yes")).unwrap(),
        Ask::Reply {
            id: 12,
            body: "yes".into()
        }
    );
    assert!(parse(&words("reply twelve yes")).is_err());
}

// ---- the mail ----

#[test]
fn a_question_is_read_once_and_its_reply_reaches_the_asker() {
    let t = Temp::new("ask");
    let (store, people) = (Store::open(&t.0).unwrap(), crew());
    let (n, to) = desk(&store, &people, "ann")
        .send(Kind::Question, "thread COD", "tabs or spaces?")
        .unwrap();
    assert_eq!(to.id, "cod");
    let mail = store.take("cod", T).unwrap();
    assert_eq!(
        desk(&store, &people, "cod").printed(&mail),
        format!("--- [{n}] Question from \"Thread ann\" (Claude Code), id ann\ntabs or spaces?\n(Answer it: obs team reply {n} \"<answer>\")")
    );
    assert_eq!(store.take("cod", T).unwrap(), vec![]);
    desk(&store, &people, "cod").reply(n, "tabs").unwrap();
    assert_eq!(store.reply_to(n).unwrap().unwrap().body, "tabs");
    assert_eq!(store.unanswered(0).unwrap(), vec![]);
}

#[test]
fn only_the_thread_a_message_was_sent_to_replies_to_it() {
    let t = Temp::new("reply");
    let (store, people) = (Store::open(&t.0).unwrap(), crew());
    let (n, _) = desk(&store, &people, "ann")
        .send(Kind::Question, "cod", "ok?")
        .unwrap();
    assert_eq!(
        desk(&store, &people, "pip").reply(n, "yes").unwrap_err(),
        format!("No message {n} was sent to this thread.")
    );
}

#[test]
fn a_name_two_threads_have_is_refused_with_their_ids_unless_one_is_in_the_project() {
    let t = Temp::new("names");
    let store = Store::open(&t.0).unwrap();
    let mut people = crew();
    people[3].name = "Thread cod".into();
    assert_eq!(
        desk(&store, &people, "ann").find("thread cod").unwrap().id,
        "cod"
    );
    people[2].name = "Thread cod".into();
    assert_eq!(
        desk(&store, &people, "ann").find("thread cod").unwrap_err(),
        "More than one thread is called thread cod. Use an id: cod, pip."
    );
    assert!(desk(&store, &people, "ann").find("ann").is_err());
}

#[test]
fn done_tells_the_starter_once_and_word_from_it_reopens_the_job() {
    let t = Temp::new("done");
    let (store, people) = (Store::open(&t.0).unwrap(), crew());
    assert!(desk(&store, &people, "cod").done("x").is_err());
    store.add_link("cod", "ann", 1, T).unwrap();
    assert_eq!(
        desk(&store, &people, "cod").done("shipped").unwrap().id,
        "ann"
    );
    assert!(desk(&store, &people, "cod").done("again").is_err());
    assert_eq!(store.take("ann", T).unwrap()[0].kind, Kind::Done);
    let (n, _) = desk(&store, &people, "ann")
        .send(Kind::Message, "cod", "one more thing")
        .unwrap();
    assert_eq!(store.link("cod").unwrap().unwrap().done_at, None);
    // Back on the job, it's told to say when that's dealt with too.
    let mail = store.take("cod", T).unwrap();
    assert_eq!(
        desk(&store, &people, "cod").printed(&mail),
        format!("--- [{n}] Message from \"Thread ann\" (Claude Code), id ann\none more thing\n(From the thread that started you. When you've dealt with it: obs team done \"<what you did>\")")
    );
    assert!(desk(&store, &people, "cod").done("that too").is_ok());
}

#[test]
fn a_started_thread_reads_its_brief_again_and_no_one_else_has_one() {
    let t = Temp::new("brief");
    let (store, people) = (Store::open(&t.0).unwrap(), crew());
    assert_eq!(
        desk(&store, &people, "cod").brief().unwrap_err(),
        "No thread started this one, so it has no brief."
    );
    store.add_link("cod", "ann", 1, T).unwrap();
    store
        .add("ann", "cod", Kind::Task, "review the diff", None, T)
        .unwrap();
    let brief = desk(&store, &people, "cod").brief().unwrap();
    assert!(brief.starts_with("You're working with another agent, \"Thread ann\" (Claude Code)"));
    assert!(brief.ends_with("The task:\n\nreview the diff"));
    assert!(brief.contains("`obs team done "));
}

#[test]
fn two_threads_stop_at_thirty_messages_an_hour() {
    let t = Temp::new("rate");
    let (store, people) = (Store::open(&t.0).unwrap(), crew());
    for i in 0..30 {
        let (a, b) = if i % 2 == 0 {
            ("ann", "cod")
        } else {
            ("cod", "ann")
        };
        store
            .add(a, b, Kind::Message, "hi", None, T - 1000)
            .unwrap();
    }
    let d = desk(&store, &people, "ann");
    assert!(d
        .send(Kind::Message, "cod", "hi")
        .unwrap_err()
        .contains("30 messages in the last hour"));
    assert!(d.send(Kind::Message, "pip", "hi").is_ok());
    let later = Desk {
        at: T + 3_600_000,
        ..desk(&store, &people, "ann")
    };
    assert!(later.send(Kind::Message, "cod", "hi").is_ok());
}

#[test]
fn a_thread_starts_four_at_once_and_teammates_go_two_deep() {
    let t = Temp::new("limits");
    let store = Store::open(&t.0).unwrap();
    let mut people = crew();
    for i in 0..4 {
        people.push(person(&format!("w{i}"), "codex", "shop"));
        assert_eq!(desk(&store, &people, "ann").may_start().unwrap(), 1);
        store.add_link(&format!("w{i}"), "ann", 1, T).unwrap();
    }
    assert!(desk(&store, &people, "ann").may_start().is_err());
    store.set_done("w0", Some(T)).unwrap();
    assert!(desk(&store, &people, "ann").may_start().is_ok());
    assert_eq!(desk(&store, &people, "w1").may_start().unwrap(), 2);
    store.add_link("pip", "w1", 2, T).unwrap();
    assert!(desk(&store, &people, "pip").may_start().is_err());
}

#[test]
fn a_whole_team_stops_at_eight_at_work_and_one_that_stopped_frees_its_place() {
    let t = Temp::new("team-cap");
    let store = Store::open(&t.0).unwrap();
    let mut people = crew();
    // ann's four, then two each under w0 and w1: eight.
    for (i, starter) in ["ann", "ann", "ann", "ann", "w0", "w0", "w1", "w1"]
        .iter()
        .enumerate()
    {
        people.push(person(&format!("w{i}"), "codex", "shop"));
        let depth = if *starter == "ann" { 1 } else { 2 };
        store.add_link(&format!("w{i}"), starter, depth, T).unwrap();
    }
    assert_eq!(
        desk(&store, &people, "w2").may_start().unwrap_err(),
        "This team already has 8 threads at work, the most allowed. Wait for one to be done."
    );
    // Someone else's team is its own count.
    assert_eq!(desk(&store, &people, "far").may_start().unwrap(), 1);
    store.set_stopped("w7", Some(T)).unwrap();
    assert_eq!(desk(&store, &people, "w2").may_start().unwrap(), 2);
}

#[test]
fn a_thread_the_guard_hasnt_heard_of_keeps_to_its_own_project() {
    let t = Temp::new("unknown");
    let (store, people) = (Store::open(&t.0).unwrap(), crew());
    let d = Desk {
        known: false,
        ..desk(&store, &people, "ann")
    };
    assert!(d
        .send(Kind::Message, "far", "hi")
        .unwrap_err()
        .contains("another project"));
    assert!(d.send(Kind::Message, "cod", "hi").is_ok());
    assert!(desk(&store, &people, "ann")
        .send(Kind::Message, "far", "hi")
        .is_ok());
}

#[test]
fn mail_older_than_asked_is_forgotten_and_the_rest_kept() {
    let t = Temp::new("prune");
    let store = Store::open(&t.0).unwrap();
    store
        .add("ann", "cod", Kind::Message, "old", None, T - 10)
        .unwrap();
    let kept = store
        .add("ann", "cod", Kind::Message, "new", None, T)
        .unwrap();
    store.add_link("cod", "ann", 1, T - 10).unwrap();
    store.add_link("pip", "ann", 1, T).unwrap();
    store.prune(T).unwrap();
    let left: Vec<i64> = store.unread().unwrap().iter().map(|m| m.id).collect();
    assert_eq!(left, [kept]);
    assert!(store.link("cod").unwrap().is_none());
    assert!(store.link("pip").unwrap().is_some());
}

#[test]
fn a_message_the_guard_refuses_isnt_sent() {
    let t = Temp::new("guard");
    let (store, people) = (Store::open(&t.0).unwrap(), crew());
    let no = |c: &str| Err(format!("no: {c}"));
    let d = Desk {
        guard: &no,
        ..desk(&store, &people, "ann")
    };
    assert_eq!(
        d.send(Kind::Message, "far", "hi").unwrap_err(),
        "no: observatory team send far x"
    );
    assert!(d.may_start().is_err());
    assert_eq!(store.unread().unwrap(), vec![]);
}

#[test]
fn the_tab_shows_a_threads_whole_team_and_no_one_elses() {
    let t = Temp::new("view");
    let store = Store::open(&t.0).unwrap();
    assert_eq!(view::team(&store, "ann").unwrap(), view::Team::default());
    store.add_link("cod", "ann", 1, T).unwrap();
    store.add_link("pip", "cod", 2, T).unwrap();
    store.add("pip", "cod", Kind::Done, "ok", None, T).unwrap();
    store
        .add("far", "other", Kind::Message, "hm", None, T)
        .unwrap();
    let team = view::team(&store, "ann").unwrap();
    assert_eq!(team.members, ["cod", "pip"]);
    assert_eq!(team.messages.len(), 1);
}

// ---- the watcher's plan ----

fn mail(id: i64, from: &str, to: &str, kind: Kind) -> Message {
    Message {
        id,
        from: from.into(),
        to: to.into(),
        kind,
        body: "x".into(),
        reply_to: None,
        at: T - 30_000,
        read_at: None,
        pointed_at: None,
        points: 0,
        noticed: false,
    }
}

fn linked(worker: &str, starter: &str) -> Link {
    Link {
        worker: worker.into(),
        starter: starter.into(),
        depth: 1,
        at: T - 300_000,
        done_at: None,
        stopped_at: None,
    }
}

fn plan(people: &[Person], unread: &[Message], unanswered: &[Message], links: &[Link]) -> Vec<Act> {
    let people: HashMap<String, Person> =
        people.iter().map(|p| (p.id.clone(), p.clone())).collect();
    acts(&Now {
        at: T,
        people: &people,
        unread,
        unanswered,
        links,
        cmd: "obs",
    })
}

fn point(to: &str, count: usize) -> Act {
    Act::Point {
        to: to.into(),
        count,
    }
}

/// The marks of the notices in `acts`, with who they go to.
fn notices(acts: &[Act]) -> Vec<(String, Mark)> {
    acts.iter()
        .filter_map(|a| match a {
            Act::Notice { to, mark, .. } => Some((to.clone(), mark.clone())),
            _ => None,
        })
        .collect()
}

#[test]
fn an_idle_thread_is_told_of_all_its_mail_in_one_line() {
    let two = [
        mail(1, "ann", "cod", Kind::Message),
        mail(2, "pip", "cod", Kind::Question),
    ];
    assert_eq!(plan(&crew(), &two, &[], &[]), [point("cod", 2)]);
}

#[test]
fn mail_waits_while_its_thread_works_asks_you_something_or_just_stopped() {
    let one = [mail(1, "ann", "cod", Kind::Message)];
    for status in ["running", "needs_feedback"] {
        let mut people = crew();
        people[1].status = status.into();
        assert_eq!(plan(&people, &one, &[], &[]), [], "{status}");
    }
    let mut people = crew();
    people[1].changed_at = T - 500;
    assert_eq!(plan(&people, &one, &[], &[]), []);
}

#[test]
fn a_thread_told_lately_isnt_told_again_and_after_three_times_its_sender_hears() {
    let told = |ago: i64, points: i64| {
        let mut m = mail(1, "ann", "cod", Kind::Message);
        (m.pointed_at, m.points) = (Some(T - ago), points);
        [m]
    };
    assert_eq!(plan(&crew(), &told(30_000, 1), &[], &[]), []);
    assert_eq!(
        plan(&crew(), &told(100_000, 1), &[], &[]),
        [point("cod", 1)]
    );
    let gave_up = plan(&crew(), &told(100_000, 3), &[], &[]);
    assert_eq!(notices(&gave_up), [("ann".into(), Mark::Message(1))]);
    assert_eq!(gave_up.len(), 1);
}

#[test]
fn mail_to_a_thread_thats_gone_tells_its_sender_once() {
    let mut people = crew();
    people[1].archived = true;
    let mut m = mail(1, "ann", "cod", Kind::Message);
    m.at = T - 120_000;
    assert_eq!(
        notices(&plan(&people, &[m.clone()], &[], &[])),
        [("ann".into(), Mark::Message(1))]
    );
    m.noticed = true;
    assert_eq!(plan(&people, &[m], &[], &[]), []);
}

#[test]
fn a_teammate_that_stops_without_saying_done_is_told_on_once() {
    let mut l = linked("cod", "ann");
    let stopped = [("ann".to_string(), Mark::Stopped("cod".into()))];
    assert_eq!(notices(&plan(&crew(), &[], &[], &[l.clone()])), stopped);
    l.stopped_at = Some(T);
    assert_eq!(plan(&crew(), &[], &[], &[l.clone()]), []);
    // Back at work, its next stop counts again.
    let mut people = crew();
    people[1].status = "running".into();
    assert_eq!(
        plan(&people, &[], &[], &[l.clone()]),
        [Act::Back {
            worker: "cod".into()
        }]
    );
    (l.stopped_at, l.done_at) = (None, Some(T));
    assert_eq!(plan(&crew(), &[], &[], &[l]), []);
}

#[test]
fn a_teammate_held_at_its_clis_trust_screen_is_told_on_once() {
    let mut people = crew();
    (people[1].begun, people[1].status) = (false, "running".into());
    let mut l = linked("cod", "ann");
    assert_eq!(
        notices(&plan(&people, &[], &[], std::slice::from_ref(&l))),
        [("ann".into(), Mark::Stopped("cod".into()))]
    );
    l.stopped_at = Some(T);
    assert_eq!(plan(&people, &[], &[], &[l.clone()]), []);
    people[1].begun = true;
    assert_eq!(
        plan(&people, &[], &[], &[l]),
        [Act::Back {
            worker: "cod".into()
        }]
    );
}

#[test]
fn a_teammate_waiting_on_an_answer_or_its_own_teammate_hasnt_stopped() {
    let l = linked("cod", "ann");
    let mut q = mail(1, "cod", "ann", Kind::Question);
    q.read_at = Some(T - 1000);
    assert_eq!(plan(&crew(), &[], &[q], std::slice::from_ref(&l)), []);
    let mut people = crew();
    people[2].status = "running".into();
    assert_eq!(plan(&people, &[], &[], &[l, linked("pip", "cod")]), []);
}

#[test]
fn a_question_read_and_left_is_told_to_its_asker() {
    let mut q = mail(1, "ann", "cod", Kind::Question);
    q.read_at = Some(T - 200_000);
    assert_eq!(
        notices(&plan(&crew(), &[], &[q.clone()], &[])),
        [("ann".into(), Mark::Message(1))]
    );
    // Read in the turn it's still in.
    let mut people = crew();
    people[1].status = "running".into();
    assert_eq!(plan(&people, &[], &[q], &[]), []);
}

#[test]
fn mail_to_a_thread_that_couldnt_be_told_for_ten_minutes_tells_its_senders_once() {
    let mut told = mail(3, "pip", "cod", Kind::Message);
    told.noticed = true;
    let unread = [
        mail(1, "ann", "cod", Kind::Message),
        mail(2, "cod", "ann", Kind::Message),
        told,
        mail(4, "pip", "cod", Kind::Notice),
    ];
    let ids = |since: i64| -> Vec<i64> {
        held(&unread, "cod", since, T)
            .iter()
            .map(|m| m.id)
            .collect()
    };
    assert_eq!(ids(T - 599_000), Vec::<i64>::new());
    assert_eq!(ids(T - 600_000), [1]);
}

// ---- what's written ----

#[test]
fn the_line_typed_into_a_thread_has_no_other_threads_words() {
    assert_eq!(
        brief::pointer(1, "~/x/observatory"),
        "You have a message from the agents you work with. Read with: ~/x/observatory team check"
    );
    assert!(!brief::pointer(3, "obs").contains('\n'));
}

#[test]
fn the_skill_replaces_its_own_file_only_and_goes_when_turned_off() {
    let t = Temp::new("skill");
    let file = t.0.join("skills/observatory-team/SKILL.md");
    let new = skill::text("~/bin/observatory");
    assert!(new.contains("~/bin/observatory team start --kind codex"));
    assert!(!new.contains("{cmd}"));
    skill::put(&t.0, Some(&new), false).unwrap();
    // A dev build beside the installed app leaves its file.
    skill::put(&t.0, Some(&skill::text("dev")), true).unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), new);
    skill::put(&t.0, None, false).unwrap();
    assert!(!file.exists());
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, "mine").unwrap();
    skill::put(&t.0, Some(&new), false).unwrap();
    skill::put(&t.0, None, false).unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "mine");
}
