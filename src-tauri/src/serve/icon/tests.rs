use super::count::Counter;
use super::*;
use crate::serve::apns::tests::{fake_apns, test_key};
use serde_json::{json, Value};
use std::path::Path;
use std::time::Duration;

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-icon-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// A paired phone with an APNs token, in `dir`.
fn phone(dir: &Path, url: &str) -> (Arc<Apns>, Arc<Devices>, String) {
    let (pem, _) = test_key();
    let apns = Arc::new(Apns::new(&pem, "K", "T", "dev.example.app", url).unwrap());
    let devices = Arc::new(Devices::open(dir));
    let code = devices.offer(1).unwrap();
    let (device, _) = devices.pair(&code, "Phone", 1).unwrap();
    devices
        .set_apns(&device.id, Some("ab".repeat(32)), None)
        .unwrap();
    (apns, devices, device.id)
}

type Rx = std::sync::mpsc::Receiver<(String, Vec<u8>)>;
fn got(rx: &Rx) -> Option<(String, Value)> {
    let (head, body) = rx.recv_timeout(Duration::from_millis(500)).ok()?;
    Some((head, serde_json::from_slice(&body).unwrap()))
}

#[test]
fn both_machines_are_added_up_and_the_other_ones_cards_go_older_by_themselves() {
    let dir = temp("sum");
    let icon = Icon::open(&dir);
    // Not counted yet: this machine's part is its prompts, as before.
    assert_eq!(icon.number("p", 2, 100), 2);
    icon.set(Some(3));
    icon.heard("p", 6, vec![0, 500, 900]);
    assert_eq!(icon.number("p", 2, 100), 6);
    assert_eq!(icon.number("p", 2, 500), 5);
    assert_eq!(icon.number("p", 2, 9_000), 4);
    // Another phone, paired with this machine only.
    assert_eq!(icon.number("q", 2, 100), 3);
    // A serve started again still knows what the other machine has.
    let again = Icon::open(&dir);
    again.set(Some(1));
    assert_eq!(again.number("p", 0, 100), 4);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_number_that_moved_goes_once_with_no_words_and_no_sound() {
    let (url, rx) = fake_apns(200, "");
    let dir = temp("quiet");
    let (apns, devices, id) = phone(&dir, &url);
    let icon = Arc::new(Icon::open(&dir));
    let settle = || {
        icon.clone()
            .settle(apns.clone(), devices.clone(), "pc".into())
    };
    // Nothing to say before it's counted.
    settle().await;
    icon.heard(&id, 4, vec![0]);
    icon.set(Some(3));
    settle().await;
    assert!(got(&rx).is_none(), "it already shows 4");
    icon.set(Some(2));
    settle().await;
    let (head, body) = got(&rx).unwrap();
    assert_eq!(body, json!({ "aps": { "badge": 3 }, "machine": "pc" }));
    let head = head.to_ascii_lowercase();
    assert!(head.contains("apns-priority: 5\r\n"), "{head}");
    assert!(head.contains("apns-collapse-id: icon\r\n"), "{head}");
    settle().await;
    assert!(got(&rx).is_none(), "once is enough");
}

#[tokio::test(flavor = "multi_thread")]
async fn with_the_app_open_the_icon_is_the_apps_until_it_goes_away() {
    let (url, rx) = fake_apns(200, "");
    let dir = temp("front");
    let (apns, devices, id) = phone(&dir, &url);
    let icon = Arc::new(Icon::open(&dir));
    let settle = || {
        icon.clone()
            .settle(apns.clone(), devices.clone(), "pc".into())
    };
    let socket = crate::serve::pairing::hold_socket(&id);
    icon.heard(&id, 1, vec![]);
    icon.set(Some(2));
    settle().await;
    assert!(got(&rx).is_none());
    // A notification that came meanwhile didn't touch the icon either.
    icon.sent(&id, 2);
    drop(socket);
    settle().await;
    assert_eq!(got(&rx).unwrap().1["aps"], json!({ "badge": 2 }));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_phone_that_cant_be_reached_isnt_tried_every_time() {
    let (url, rx) = fake_apns(500, "");
    let dir = temp("down");
    let (apns, devices, _) = phone(&dir, &url);
    let icon = Arc::new(Icon::open(&dir));
    icon.set(Some(2));
    for _ in 0..3 {
        icon.clone()
            .settle(apns.clone(), devices.clone(), "pc".into())
            .await;
    }
    assert!(got(&rx).is_some());
    assert!(got(&rx).is_none());
}

/// Says how often it was run, so a count that ran nothing repeats the last.
const RUNS: &str = r#"
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const world = JSON.parse((await lines.next()).value);
console.log(JSON.stringify({ read: [{ id: 'a1', session: 'no-such-log', kind: 'claude' }], last: 12 }));
const talk = JSON.parse((await lines.next()).value);
if (talk.a1 !== null) process.exit(1);
appendFileSync(world.log, 'x');
console.log(JSON.stringify({ n: readFileSync(world.log, 'utf8').length, until: world.until }));
process.stdin.destroy();
"#;

async fn n(c: &mut Counter, world: Value, now: i64) -> Option<usize> {
    c.count(world, now).await.map(|c| c.n)
}

#[tokio::test(flavor = "multi_thread")]
async fn the_rule_runs_only_when_something_moved_or_a_card_is_due() {
    let dir = temp("rule");
    let transcripts = Box::leak(Box::default());
    let path = std::env::var("PATH").unwrap();
    let mut c = Counter::with(&dir, transcripts, RUNS, Some(path.clone()));
    let world = |x: i64| json!({ "x": x, "until": 5_000, "log": dir.join("log") });
    assert_eq!(n(&mut c, world(1), 1_000).await, Some(1));
    assert_eq!(n(&mut c, world(1), 4_999).await, Some(1));
    assert_eq!(n(&mut c, world(1), 5_000).await, Some(2));
    assert_eq!(n(&mut c, world(2), 1_000).await, Some(3));
    // One that ends without a word gives no number, and isn't run again at once.
    let mut c = Counter::with(&dir, transcripts, "process.exit(1)", Some(path));
    assert_eq!(n(&mut c, world(1), 1_000).await, None);
    assert_eq!(n(&mut c, world(1), 2_000).await, None);
    let mut none = Counter::with(&dir, transcripts, "", None);
    assert_eq!(n(&mut none, world(1), 1_000).await, None);
}
