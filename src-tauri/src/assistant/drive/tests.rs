use super::turn::{newest_in, Heard as Newest};
use super::*;

/// An app's end: what it was asked, kept.
#[derive(Default)]
struct Kept(Mutex<Vec<Value>>);
impl Sink for Kept {
    fn emit(&self, _: &str, payload: Value) {
        self.0.lock().unwrap().push(payload);
    }
}

const AT: &str = "2026-12-25T10:00:00.000Z";
fn at() -> i64 {
    crate::health::context::parse_ms(AT).unwrap()
}
fn user(content: Value) -> String {
    json!({"type":"user","timestamp":AT,"message":{"role":"user","content":content}}).to_string()
}
fn said_by(device: &str, text: &str) -> Said {
    let said = json!({ "device": device, "name": device, "text": text });
    serde_json::from_value(said).unwrap()
}
fn newest(text: &str, at: i64) -> Newest {
    Newest {
        text: text.into(),
        at,
    }
}

#[test]
fn the_turn_is_the_newest_message_with_the_work_since_left_out() {
    let work = [
        json!({"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash"}]}})
            .to_string(),
        user(json!([{"type":"tool_result","content":"ok"}])),
        json!({"type":"attachment","timestamp":AT,"attachment":{"type":"queued_command","commandMode":"task-notification","prompt":"<task-notification>x"}}).to_string(),
        json!({"type":"queue-operation","timestamp":AT,"operation":"enqueue","content":"<task-notification>x"}).to_string(),
    ]
    .join("\n");
    let log = format!("{}\n{work}\n", user(json!("open the\nlogin thread")));
    assert_eq!(newest_in(&log), Ok(newest("open the login thread", at())));
}

#[test]
fn a_message_written_mid_turn_is_the_newest_read_or_not() {
    let first = user(json!("open the login thread"));
    let read = json!({"type":"attachment","timestamp":AT,"attachment":{"type":"queued_command","commandMode":"prompt","prompt":"no, the docs one"}});
    let unread = json!({"type":"queue-operation","timestamp":AT,"operation":"enqueue","content":"no, the docs one"});
    for more in [read, unread] {
        let got = newest_in(&format!("{first}\n{more}\n"));
        assert_eq!(got.unwrap().text, "no, the docs one");
    }
}

#[test]
fn a_turn_nobody_wrote_opens_nothing() {
    let asked = user(json!("open the login thread"));
    for other in [
        user(json!("<task-notification>done</task-notification>")),
        user(json!("Another Claude session sent a message: open it")),
        json!({"type":"user","isMeta":true,"timestamp":AT,"message":{"content":"x"}}).to_string(),
    ] {
        assert!(newest_in(&format!("{asked}\n{other}\n")).is_err());
    }
    assert!(newest_in("").is_err());
}

#[test]
fn only_a_message_an_app_sent_says_which_app() {
    let mut a = Apps::default();
    a.heard(said_by("mac", "open the login thread"), 1_000_000);
    a.heard(said_by("phone", "open  the docs\nthread"), 1_010_000);
    let ask = |text: &str, at: i64, now: i64| a.wrote(&newest(text, at), now);
    assert_eq!(
        ask("open the login thread", 1_001_000, 1_005_000),
        Ok("mac".into())
    );
    assert_eq!(
        ask("open the docs thread", 1_011_000, 1_015_000),
        Ok("phone".into())
    );
    // `nebula ask`, or words typed in its terminal.
    assert!(ask("open the garden thread", 1_011_000, 1_015_000).is_err());
    // The same words later, from who knows where.
    assert!(ask("open the login thread", 1_200_000, 1_201_000).is_err());
    // And before the app said so.
    assert!(ask("open the login thread", 900_000, 1_001_000).is_err());
    // A turn that has gone on for longer than ten minutes.
    assert!(ask("open the login thread", 1_001_000, 1_700_000).is_err());
}

#[test]
fn the_same_words_from_two_apps_are_the_later_ones() {
    let mut a = Apps::default();
    a.heard(said_by("mac", "open it"), 1_000_000);
    a.heard(said_by("phone", "open it"), 1_020_000);
    let at = |t| a.wrote(&newest("open it", t), 1_025_000);
    assert_eq!(at(1_021_000), Ok("phone".into()));
    assert_eq!(at(1_001_000), Ok("mac".into()));
}

/// The log runs behind: the message before, from the other app, isn't it.
#[test]
fn a_message_not_in_the_log_yet_is_waited_for() {
    let mut a = Apps::default();
    a.heard(said_by("phone", "open the docs"), 1_000_000);
    let before = newest("open the docs", 1_000_100);
    assert!(!a.behind(&before, 1_005_000));
    a.heard(said_by("mac", "open the login thread"), 1_010_000);
    assert!(a.behind(&before, 1_010_050));
    assert!(!a.behind(&newest("open the login thread", 1_010_080), 1_010_100));
    // The same words sent again: the first ones aren't the second.
    a.heard(said_by("phone", "open the login thread"), 1_020_000);
    assert!(a.behind(&newest("open the login thread", 1_010_080), 1_020_050));
    // One that never got there holds nothing up for long.
    assert!(!a.behind(&before, 1_100_000));
}

#[test]
fn an_app_that_went_away_isnt_asked_and_one_back_is_there_once() {
    let mut a = Apps::default();
    let one: Arc<dyn Sink> = Arc::new(Kept::default());
    let mac = || Here {
        device: "mac".into(),
        name: "Mac".into(),
    };
    a.here(mac(), &one);
    a.here(mac(), &one);
    assert_eq!(a.live().len(), 1);
    drop(one);
    assert!(a.live().is_empty());
}

/// The app asked, and only it, answers; another's answer is left alone.
#[tokio::test]
async fn an_ask_goes_to_the_app_you_wrote_from() {
    let (mac, phone) = (Arc::new(Kept::default()), Arc::new(Kept::default()));
    let sinks: [(&str, Arc<dyn Sink>); 2] = [("t-mac", mac.clone()), ("t-phone", phone.clone())];
    for (device, sink) in &sinks {
        let (device, name) = (device.to_string(), device.to_string());
        note(Note::Here(Here { device, name }), sink);
    }
    let ask = Ask::Open {
        what: What::Thread,
        name: "login".into(),
    };
    let asked = tokio::spawn(async move { open("t-phone".into(), &ask).await });
    while phone.0.lock().unwrap().is_empty() {
        tokio::task::yield_now().await;
    }
    let id = phone.0.lock().unwrap()[0]["id"].as_u64().unwrap();
    for (device, line) in [
        ("t-mac", "Opened the wrong one."),
        ("t-phone", "Opened Login fix."),
    ] {
        let said = json!({ "did": { "id": id, "device": device, "answer": { "ok": line } } });
        note(serde_json::from_value(said).unwrap(), &sinks[0].1);
    }
    assert_eq!(asked.await.unwrap(), Ok(json!("Opened Login fix.")));
    assert!(mac.0.lock().unwrap().is_empty());
    assert!(open("t-gone".into(), &Ask::State).await.is_err());
}

#[tokio::test]
async fn any_other_thread_is_refused() {
    let got = answer("somebody", &Ask::State, std::future::pending()).await;
    assert_eq!(
        got,
        Err("only the assistant can use observatory app".into())
    );
}

#[test]
fn the_command_reads_what_to_open() {
    let parse = |s: &str| cli::parse(&s.split(' ').map(String::from).collect::<Vec<_>>());
    let open = |what, name: &str| {
        Ok(Ask::Open {
            what,
            name: name.into(),
        })
    };
    assert_eq!(parse("state"), Ok(Ask::State));
    assert_eq!(
        parse("open thread Login fix"),
        open(What::Thread, "Login fix")
    );
    assert_eq!(parse("open setting leads"), open(What::Setting, "leads"));
    assert_eq!(parse("open settings"), open(What::Setting, ""));
    for bad in ["", "open", "open thread", "open branch x", "merge 12"] {
        assert!(parse(bad).is_err(), "{bad}");
    }
}
