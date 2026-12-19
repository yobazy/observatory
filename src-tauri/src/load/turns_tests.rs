use super::heavy_cli::{
    self, covered, memory_floor, parse, short, title, turns_for, wait_for_turn, GAVE_UP,
};
use super::shim;
use super::turns::{state, Kind, Look, Step, Ticket};
use super::{Memory, GB};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

struct Tmp(PathBuf);
impl Tmp {
    fn new(name: &str) -> Tmp {
        let d = std::env::temp_dir().join(format!("obs-turns-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        Tmp(d)
    }
}
impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn step(what: &str, since: u64) -> Step {
    Step {
        pid: 1,
        what: what.into(),
        place: "shop".into(),
        since,
    }
}
fn ticket(dir: &Path, what: &str, since: u64) -> Ticket {
    Ticket::take(dir, Kind::Build, step(what, since)).unwrap()
}
fn look(t: &Ticket, turns: usize) -> Look {
    t.look(turns, |_| None).unwrap()
}
fn mem(total: u64, available: u64) -> Memory {
    Memory {
        total,
        available,
        swap_total: 0,
        swap_free: 0,
    }
}

#[test]
fn two_builds_have_both_turns_and_a_third_starts_when_one_ends() {
    let tmp = Tmp::new("third");
    let d = &tmp.0;
    let (a, b, c) = (ticket(d, "a", 1), ticket(d, "b", 2), ticket(d, "c", 3));
    let Look::Yours(first) = look(&a, 2) else {
        panic!()
    };
    drop(a);
    let Look::Yours(_second) = look(&b, 2) else {
        panic!()
    };
    drop(b);
    let Look::Taken { by, ahead } = look(&c, 2) else {
        panic!()
    };
    assert_eq!(ahead, 0);
    let mut names: Vec<_> = by.iter().map(|s| s.what.as_str()).collect();
    names.sort_unstable();
    assert_eq!(names, ["a", "b"]);
    assert_eq!(state(d).waiting, [step("c", 3)]);
    // The sandbox app's one turn is another line.
    let app = Ticket::take(d, Kind::App, step("app", 4)).unwrap();
    assert!(matches!(look(&app, 1), Look::Yours(_)));

    drop(first);
    assert!(matches!(look(&c, 2), Look::Yours(_)));
}

#[test]
fn waiters_go_in_the_order_they_came() {
    let tmp = Tmp::new("order");
    let (first, second) = (ticket(&tmp.0, "a", 10), ticket(&tmp.0, "b", 20));
    assert!(matches!(
        look(&second, 1),
        Look::Taken { ahead: 1, ref by } if by.is_empty()
    ));
    let turn = look(&first, 1);
    assert!(matches!(turn, Look::Yours(_)));
    drop((first, turn));
    assert!(matches!(look(&second, 1), Look::Yours(_)));
}

#[test]
fn a_dead_waiter_ahead_holds_no_one() {
    let tmp = Tmp::new("deadwait");
    // Its file is there, as a killed process leaves it, and no one locks it.
    let dead = tmp.0.join("build.0000000000001-99-0000.wait");
    std::fs::write(&dead, serde_json::to_string(&step("dead", 1)).unwrap()).unwrap();
    let mine = ticket(&tmp.0, "mine", 2);
    assert!(matches!(look(&mine, 1), Look::Yours(_)));
    assert!(!dead.exists());
}

/// Run by the test below in a process of its own: take a turn and keep it.
#[test]
#[ignore]
fn child_holds_a_turn() {
    let Some(dir) = std::env::var_os("OBS_TEST_TURNS") else {
        return;
    };
    let t = ticket(Path::new(&dir), "child", 1);
    let _turn = look(&t, 1);
    std::thread::sleep(Duration::from_secs(60));
}

#[test]
fn a_killed_owner_frees_its_turn() {
    let tmp = Tmp::new("killed");
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "load::turns_tests::child_holds_a_turn",
            "--ignored",
        ])
        .env("OBS_TEST_TURNS", &tmp.0)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let until = std::time::Instant::now() + Duration::from_secs(20);
    while state(&tmp.0).running.is_empty() {
        assert!(std::time::Instant::now() < until, "the child took no turn");
        std::thread::sleep(Duration::from_millis(20));
    }
    let mine = ticket(&tmp.0, "mine", 2);
    assert!(matches!(look(&mine, 1), Look::Taken { .. }));
    // SIGKILL: it gets to clean up nothing.
    child.kill().unwrap();
    child.wait().unwrap();
    assert!(matches!(look(&mine, 1), Look::Yours(_)));
}

#[test]
fn a_wait_past_its_limit_gives_up_and_says_why() {
    let tmp = Tmp::new("limit");
    let (a, b) = (ticket(&tmp.0, "cargo test", 1), ticket(&tmp.0, "b", 2));
    let _turn = look(&a, 1);
    let mut said = Vec::new();
    let got = wait_for_turn(
        &b,
        Duration::ZERO,
        "pc",
        1,
        |_, _| None,
        |l| said.push(l.to_string()),
    )
    .unwrap();
    assert_eq!(
        got.unwrap_err(),
        "waiting: a heavy step is running on pc (cargo test in shop), 1 ahead in line"
    );
    assert_eq!(GAVE_UP, 75);
}

#[test]
fn a_build_waits_for_memory_and_disk() {
    let s = Duration::from_secs;
    let low = mem(31 * GB, 2 * GB);
    assert_eq!(
        short(Some(&low), None, 0, s(0), "pc").as_deref(),
        Some("memory is low on pc (2 GB of 31 GB free)")
    );
    // Alone, it goes after five minutes; beside another, it waits on.
    assert_eq!(short(Some(&low), None, 0, s(300), "pc"), None);
    assert!(short(Some(&low), None, 1, s(300), "pc").is_some());
    // Enough for one, not for a second beside it.
    let some = mem(31 * GB, 4 * GB);
    assert_eq!(short(Some(&some), None, 0, s(0), "pc"), None);
    assert!(short(Some(&some), None, 1, s(0), "pc").is_some());
    // Disk doesn't come back by waiting, but a build there would fail.
    assert_eq!(
        short(Some(&some), Some(3 * GB), 0, s(9999), "pc").as_deref(),
        Some("disk is low on pc (3 GB free)")
    );
    assert_eq!(short(None, None, 1, s(0), "pc"), None);
}

#[test]
fn full_swap_doubles_what_must_stay_free() {
    let mut m = mem(30 * GB, 13 * GB);
    assert_eq!(memory_floor(&m), 3 * GB);
    (m.swap_total, m.swap_free) = (7 * GB, 0);
    assert_eq!(memory_floor(&m), 6 * GB);
    assert_eq!(memory_floor(&mem(8 * GB, 0)), 3 * GB / 2);
    assert_eq!(memory_floor(&mem(128 * GB, 0)), 4 * GB);
    assert_eq!(turns_for(Kind::Build, Some(&m)), 2);
    assert_eq!(turns_for(Kind::Build, Some(&mem(16 * GB, 0))), 1);
    assert_eq!(turns_for(Kind::Build, None), 1);
    assert_eq!(turns_for(Kind::App, Some(&m)), 1);
}

fn words(s: &str) -> Vec<String> {
    s.split_whitespace().map(String::from).collect()
}

#[test]
fn its_options_end_at_the_command() {
    let ask = parse(&words("--kind app --wait 3 -- npm run --wait 9"), Some("7")).unwrap();
    assert_eq!((ask.kind, ask.wait), (Kind::App, Duration::from_secs(180)));
    assert_eq!(ask.command, words("npm run --wait 9"));
    let ask = parse(&words("-- cargo test"), Some("7")).unwrap();
    assert_eq!(ask.wait, Duration::from_secs(420));
    assert_eq!(
        parse(&[], Some("soon")).unwrap().wait,
        Duration::from_secs(1200)
    );
    assert!(parse(&words("cargo test"), None).is_err());
    assert!(parse(&words("--kind game -- x"), None).is_err());
    assert!(parse(&words("--wait"), None).is_err());
    assert!(heavy_cli::cli_entry(&words("serve")).is_none());
    assert_eq!(
        title(&words("/usr/bin/cargo +1.98.1 test --locked x")),
        "cargo test"
    );
    assert_eq!(title(&words("npm run tauri dev")), "npm run tauri");
}

#[test]
fn a_step_inside_one_with_a_turn_needs_none() {
    assert!(covered(Some("build"), Kind::Build));
    assert!(covered(Some("app,build"), Kind::Build));
    assert!(covered(Some("off"), Kind::App));
    assert!(!covered(Some("app"), Kind::Build));
    assert!(!covered(None, Kind::Build));
}

/// The thread's `cargo`, with stand-ins for the app and the real cargo that
/// say what they were run with.
#[test]
fn a_threads_cargo_takes_a_turn_only_for_full_builds() {
    let tmp = Tmp::new("shim");
    let (bin, real) = (tmp.0.join("my bin"), tmp.0.join("real"));
    std::fs::create_dir_all(&real).unwrap();
    let app = tmp.0.join("app");
    crate::spawn_on::put_script(&app, "#!/bin/sh\necho \"app $*\"\n").unwrap();
    crate::spawn_on::put_script(&real.join("cargo"), "#!/bin/sh\necho \"cargo $*\"\n").unwrap();
    shim::install_for(&bin, &app, true).unwrap();
    let run = |args: &str| {
        let path = format!("{}:{}:/usr/bin:/bin", bin.display(), real.display());
        let out = Command::new(bin.join("cargo"))
            .args(words(args))
            .env("PATH", path)
            .output()
            .unwrap();
        String::from_utf8(out.stdout).unwrap().trim().to_string()
    };
    assert_eq!(run("test --locked"), "app heavy -- cargo test --locked");
    assert_eq!(
        run("+1.98.1 clippy --all-targets"),
        "app heavy -- cargo +1.98.1 clippy --all-targets"
    );
    assert_eq!(run("fmt --check"), "cargo fmt --check");
    assert_eq!(run("run --example e2e"), "cargo run --example e2e");
    assert_eq!(run("--version"), "cargo --version");
    // The app has moved: the real cargo, rather than none.
    std::fs::remove_file(&app).unwrap();
    assert_eq!(run("test"), "cargo test");
    // No cargo on this machine: no stand-in pretending there is.
    shim::install_for(&bin, &app, false).unwrap();
    assert!(!bin.join("cargo").exists());
    shim::install_for(&bin, &app, false).unwrap();
}
