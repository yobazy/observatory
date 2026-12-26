use super::heavy_cli::{
    self, cargo_jobs, command_in, covered, disk_low, memory_floor, output_folders, parse, short,
    title, turns_for, wait_for_turn, GAVE_UP,
};
use super::shim;
use super::turns::{state, Kind, Look, Step, Ticket, Turn};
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

    // Model the descriptor inherited by another test's child before exec.
    let _inherited = first.duplicate_file();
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

/// A child being started holds a copy of every open file until it execs, so
/// asking whether a turn is free mustn't leave its lock to the closing.
#[test]
fn a_free_turn_is_free_while_other_threads_start_programs() {
    let tmp = Tmp::new("forks");
    let done = std::sync::atomic::AtomicBool::new(false);
    let refused = std::thread::scope(|s| {
        for _ in 0..4 {
            s.spawn(|| {
                while !done.load(std::sync::atomic::Ordering::Relaxed) {
                    let _ = Command::new("true").current_dir("/").status();
                }
            });
        }
        let refused = (0..300)
            .filter(|n| !matches!(look(&ticket(&tmp.0, "a", *n), 1), Look::Yours(_)))
            .count();
        done.store(true, std::sync::atomic::Ordering::Relaxed);
        refused
    });
    assert_eq!(refused, 0);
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
fn a_lent_turn_lasts_as_long_as_the_command_unless_it_ended() {
    let tmp = Tmp::new("lent");
    let start = |turn: &Turn| {
        let mut sleep = Command::new("sleep");
        turn.lend(sleep.arg("60"));
        sleep.spawn().unwrap()
    };
    let (a, b) = (ticket(&tmp.0, "a", 1), ticket(&tmp.0, "b", 2));
    let Look::Yours(turn) = look(&a, 1) else {
        panic!()
    };
    drop(a);
    // Its owner goes as a killed one does, without unlocking.
    let mut child = start(&turn);
    turn.leave();
    assert!(matches!(look(&b, 1), Look::Taken { .. }));
    child.kill().unwrap();
    child.wait().unwrap();
    // Another test's child can have a copy until it execs.
    let until = std::time::Instant::now() + Duration::from_secs(20);
    let turn = loop {
        if let Look::Yours(turn) = look(&b, 1) {
            break turn;
        }
        assert!(std::time::Instant::now() < until, "still taken");
        std::thread::sleep(Duration::from_millis(20));
    };
    // The command is done, and something it left running keeps no turn.
    let mut left = start(&turn);
    drop(turn);
    assert!(matches!(look(&b, 1), Look::Yours(_)));
    left.kill().unwrap();
    left.wait().unwrap();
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
fn a_build_waits_for_memory() {
    let s = Duration::from_secs;
    let low = mem(31 * GB, 2 * GB);
    assert_eq!(
        short(Some(&low), 0, s(0), false, "pc").as_deref(),
        Some("memory is low on pc (2 GB of 31 GB free)")
    );
    // Alone, it goes after five minutes; beside another, it waits on.
    assert_eq!(short(Some(&low), 0, s(300), false, "pc"), None);
    assert!(short(Some(&low), 1, s(300), false, "pc").is_some());
    // Enough for one, not for a second beside it.
    let some = mem(31 * GB, 4 * GB);
    assert_eq!(short(Some(&some), 0, s(0), false, "pc"), None);
    assert!(short(Some(&some), 1, s(0), false, "pc").is_some());
    assert_eq!(short(None, 1, s(0), false, "pc"), None);
}

#[test]
fn a_full_disk_refuses_only_the_builds_that_write_to_it() {
    assert_eq!(
        disk_low(Some(3 * GB), "pc").as_deref(),
        Some("disk is low on pc (3 GB free)")
    );
    assert_eq!(disk_low(Some(6 * GB), "pc"), None);
    assert_eq!(disk_low(None, "pc"), None);
    // Where cargo was told to write, not where it runs.
    let tmp = Tmp::new("out");
    let cwd = Path::new("/");
    let set = tmp.0.join("not/made/yet").to_string_lossy().into_owned();
    let var = |name: &str| (name == "CARGO_TARGET_DIR").then(|| set.clone());
    let none = |_: &str| None;
    assert_eq!(output_folders(cwd, &[], var), vec![tmp.0.clone()]);
    let told = words(&format!("cargo test --target-dir {set}"));
    assert_eq!(output_folders(cwd, &told, none), vec![tmp.0.clone()]);
    let both = words(&format!("cargo test --target-dir={}", "/"));
    assert_eq!(output_folders(cwd, &both, var), [tmp.0.clone(), "/".into()]);
    // The checkout's own target, from a folder inside it; else where it runs.
    let inner = tmp.0.join("app/src");
    std::fs::create_dir_all(&inner).unwrap();
    std::fs::create_dir_all(tmp.0.join("app/.git")).unwrap();
    assert_eq!(output_folders(&inner, &[], none), vec![inner.clone()]);
    std::fs::create_dir_all(tmp.0.join("app/target")).unwrap();
    assert_eq!(
        output_folders(&inner, &[], none),
        [tmp.0.join("app/target")]
    );
}

#[test]
fn the_command_behind_a_turn_is_the_one_the_guards_judge() {
    let at = |s: &str| command_in(&words(s));
    assert_eq!(
        at("/x/bin/observatory heavy --kind app -- sudo id"),
        Some(5)
    );
    assert_eq!(at("observatory heavy -- cargo test -- x"), Some(3));
    assert_eq!(at("observatory heavy"), None);
    assert_eq!(at("observatory heavy --"), None);
    assert_eq!(at("observatory spawn -- x"), None);
}

#[test]
fn full_swap_doubles_what_must_stay_free() {
    let mut m = mem(30 * GB, 13 * GB);
    assert_eq!(memory_floor(&m), 3 * GB);
    (m.swap_total, m.swap_free) = (7 * GB, 0);
    assert_eq!(memory_floor(&m), 6 * GB);
    assert_eq!(memory_floor(&mem(8 * GB, 0)), 3 * GB / 2);
    assert_eq!(memory_floor(&mem(2 * GB, 0)), GB / 2);
    assert_eq!(memory_floor(&mem(128 * GB, 0)), 4 * GB);
    assert_eq!(turns_for(Kind::Build, Some(&m), false), 2);
    assert_eq!(turns_for(Kind::Build, Some(&mem(16 * GB, 0)), false), 1);
    assert_eq!(turns_for(Kind::Build, None, false), 1);
    assert_eq!(turns_for(Kind::App, Some(&m), false), 1);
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
    crate::spawn_on::put_script(&app, "#!/bin/sh\n# observatory heavy\necho \"app $*\"\n").unwrap();
    crate::spawn_on::put_script(&real.join("cargo"), "#!/bin/sh\necho \"cargo $*\"\n").unwrap();
    shim::install_for(&bin, &app, true).unwrap();
    let beside = bin.join("observatory");
    crate::spawn_on::put_script(&beside, "#!/bin/sh\n# observatory heavy\n").unwrap();
    let run_at = |first: &str, args: &str| {
        let path = format!("{first}:{}::/usr/bin:/bin", real.display());
        // A script just written is "busy" while another test, starting a
        // process of its own, still has it open.
        for _ in 0..100 {
            let out = Command::new(bin.join("cargo"))
                .args(words(args))
                .env("PATH", &path)
                .env_remove("OBSERVATORY_HEAVY")
                .env("OBSERVATORY_SERVE_DIR", &tmp.0)
                .current_dir(&tmp.0)
                .output();
            match out {
                Ok(o) if o.status.success() => {
                    return String::from_utf8(o.stdout).unwrap().trim().to_string()
                }
                _ => std::thread::sleep(Duration::from_millis(20)),
            }
        }
        panic!("cargo {args} never ran");
    };
    let own = bin.display().to_string();
    let run = |args: &str| run_at(&own, args);
    assert_eq!(run("test --locked"), "app heavy -- cargo test --locked");
    assert_eq!(
        run("+1.98.1 clippy --all-targets"),
        "app heavy -- cargo +1.98.1 clippy --all-targets"
    );
    assert_eq!(run("fmt --check"), "cargo fmt --check");
    if cfg!(target_os = "linux") {
        assert!(run("run --example e2e").contains("--observatory-ran"));
    } else {
        assert_eq!(run("run --example e2e"), "cargo run --example e2e");
    }
    assert_eq!(run("--version"), "cargo --version");
    // Its own folder written another way: still not itself, over and over.
    assert_eq!(run_at(&format!("{own}/"), "fmt"), "cargo fmt");
    assert_eq!(run_at(&format!("{own}/../my bin"), "fmt"), "cargo fmt");
    if cfg!(target_os = "linux") {
        std::fs::remove_file(&app).unwrap();
        let code = Command::new(bin.join("cargo"))
            .arg("test")
            .env_remove("OBSERVATORY_HEAVY")
            .env("OBSERVATORY_SERVE_DIR", &tmp.0)
            .status()
            .unwrap()
            .code();
        assert_eq!(code, Some(75));
        return;
    }
    // An older app, which has no `heavy` and would open its window instead.
    std::fs::write(&beside, "#!/bin/sh\n# observatory spawn\n").unwrap();
    assert_eq!(run("test"), "cargo test");
    std::fs::write(&beside, "#!/bin/sh\n# observatory heavy\n").unwrap();
    // The app has moved: the real cargo, rather than none.
    std::fs::remove_file(&app).unwrap();
    assert_eq!(run("test"), "cargo test");
    // No cargo on this machine: no stand-in pretending there is.
    shim::install_for(&bin, &app, false).unwrap();
    assert!(!bin.join("cargo").exists());
    shim::install_for(&bin, &app, false).unwrap();
}

#[test]
fn linux_builds_serialize_and_never_age_out_of_the_memory_check() {
    let mut pc = mem(31 * GB, 6 * GB - 1);
    assert_eq!(turns_for(Kind::Build, Some(&pc), true), 1);
    let check = |m: &Memory| short(Some(m), 0, Duration::from_secs(1200), true, "pc");
    assert!(check(&pc).is_some());
    pc.available += 1;
    assert_eq!(check(&pc), None);
    assert_eq!(check(&mem(8 * GB, 2 * GB)), None);
    // Not known is not enough.
    assert_eq!(
        short(None, 0, Duration::from_secs(1200), true, "pc").as_deref(),
        Some("memory can't be read on pc")
    );
}

#[test]
fn a_guarded_build_gets_two_jobs_unless_told_otherwise() {
    assert_eq!(cargo_jobs(true, None), Some("2"));
    assert_eq!(cargo_jobs(true, Some("")), Some("2"));
    assert_eq!(cargo_jobs(true, Some("8")), None);
    assert_eq!(cargo_jobs(false, None), None);
}
