//! The process the rules run in, with stand-ins for the rules: they say what
//! the test needs over the same line and nothing real is reached.

use super::super::tests::Dir;
use super::*;

const NOW: i64 = 1_800_000_000_000;

const RULES_OK: &str = r#"
import { createInterface } from 'node:readline';
const say = (id, cmd, args = {}) => process.stdout.write(JSON.stringify({ id, cmd, args }) + '\n');
say(1, 'lead_hand_beat', { beat: { leads: [{ id: 'L', level: 3 }], left: 0 } });
say(2, 'write_desktop_prefs');
createInterface({ input: process.stdin }).on('line', (l) => {
  const { id, err } = JSON.parse(l);
  if (id === 2) say(3, 'lead_hand_beat', { beat: { leads: [{ id: err, level: 3 }], left: 0 } });
}).on('close', () => process.exit(0));
"#;

fn keeper(dir: &Path, rules: &str) -> Keeper {
    let path = std::env::var("PATH").unwrap_or_default();
    Keeper::new(dir.into(), "k".into(), rules, &path)
}

/// Tick until `ok`, as time goes by.
async fn until(k: &mut Keeper, ok: impl Fn(&Keeper) -> bool) {
    for _ in 0..500 {
        k.tick(now());
        if ok(k) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("it never happened: {:?}", k.going);
}

fn first(k: &Keeper) -> &str {
    k.going.beat.leads.first().map_or("", |l| l.id.as_str())
}

#[tokio::test(flavor = "multi_thread")]
async fn the_rules_are_heard_and_may_not_change_your_settings() {
    let dir = Dir::new("h1");
    let mut k = keeper(dir.path(), RULES_OK);
    until(&mut k, |k| {
        first(k) == "write_desktop_prefs is for your apps"
    })
    .await;
    assert!(k.going.why.is_none());
    // Of two serves only the one with the lease runs them.
    let mut other = keeper(dir.path(), RULES_OK);
    other.tick(now());
    assert!(other.running.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn rules_that_end_are_started_again_after_a_wait() {
    let dir = Dir::new("h2");
    let mut k = keeper(dir.path(), "process.exit(3)");
    until(&mut k, |k| k.failed == 1).await;
    assert!(k.running.is_none());
    assert!(k.going.why.as_deref().unwrap().contains("they ended"));
    let next = k.next;
    k.tick(next - 1);
    assert!(k.running.is_none());
    k.tick(next);
    assert!(k.running.is_some());
}

#[test]
fn a_clock_put_back_doesnt_hold_up_the_next_start() {
    let dir = Dir::new("h6");
    let mut k = keeper(dir.path(), "");
    k.next = NOW + 3_600_000;
    k.tick(NOW);
    assert_eq!(k.next, NOW + MOST_WAIT_MS);
}

#[tokio::test(flavor = "multi_thread")]
async fn rules_that_never_reach_nebula_say_so() {
    let dir = Dir::new("h7");
    let mut k = keeper(dir.path(), "setInterval(() => {}, 1000)");
    until(&mut k, |k| k.running.is_some()).await;
    k.tick(now() + store::FRESH_MS);
    assert_eq!(k.going.why.as_deref(), Some("it can't reach nebula there"));
}

#[tokio::test(flavor = "multi_thread")]
async fn rules_that_fall_silent_are_started_again() {
    let dir = Dir::new("h3");
    let mut k = keeper(dir.path(), "setInterval(() => {}, 1000)");
    k.tick(now());
    k.tick(now() + SILENT_MS / 2);
    assert!(k.running.is_some());
    k.tick(now() + SILENT_MS + 1_000);
    assert!(k.running.is_none());
    assert!(k
        .going
        .why
        .as_deref()
        .unwrap()
        .contains("stopped answering"));
}

#[tokio::test(flavor = "multi_thread")]
async fn switched_off_they_end_once_nothing_is_left() {
    let dir = Dir::new("h4");
    let mut k = keeper(
        dir.path(),
        "process.stdin.resume(); process.stdout.write(JSON.stringify({ id: 1, cmd: 'lead_hand_beat', args: { beat: { leads: [], left: 0 } } }) + '\\n')",
    );
    until(&mut k, |k| k.going.seen.is_some()).await;
    assert!(k.running.is_some());
    store::change(&store::path(dir.path(), "k"), |s| s.off = true).unwrap();
    k.tick(now());
    assert!(k.running.is_none());
    k.tick(now() + MOST_WAIT_MS);
    assert!(k.running.is_none());
    store::change(&store::path(dir.path(), "k"), |s| s.off = false).unwrap();
    k.tick(now() + MOST_WAIT_MS);
    assert!(k.running.is_some());
}

#[test]
fn a_switch_turned_off_waits_for_what_was_begun() {
    let beat = |leads: &[&str], left| Beat {
        leads: leads
            .iter()
            .map(|id| store::Led {
                id: (*id).into(),
                level: 1,
            })
            .collect(),
        left,
    };
    assert!(!finished(false, Some(&beat(&[], 0))));
    assert!(!finished(true, Some(&beat(&["L"], 0))));
    assert!(!finished(true, Some(&beat(&[], 1))));
    assert!(finished(true, Some(&beat(&[], 0))));
}

#[test]
fn it_says_why_it_cant() {
    let dir = Dir::new("h5");
    let none = start(dir.path(), "k", "", "").err();
    assert_eq!(
        none.as_deref(),
        Some("this build of its server came without them")
    );
    assert_eq!(
        node(&dir.path().to_string_lossy()),
        Err("Node.js isn't installed there".into())
    );
    assert_eq!(
        [wait_ms(0), wait_ms(1), wait_ms(9)],
        [5_000, 10_000, MOST_WAIT_MS]
    );
}
