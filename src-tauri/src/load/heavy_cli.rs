//! `observatory heavy [--kind build|app|test|start] [--wait MINUTES] -- <command>`
//! (S153): wait for a turn (turns.rs), run the command, and end with its exit
//! code. Why it waits goes to stderr. With no command it lists the turns.
//! A `start` waits only for memory, and then this process becomes the command.
//! `--as-needed` is the thread's own npm asking (js-shim.sh): sort.rs says
//! which kind the command is, and one that's neither runs at once.

mod child;

use super::sort::{self, At};
use super::turns::{self, Kind, Look, Step, Ticket, Turn};
use super::{Memory, GB};
use child::run_command;
use std::io::IsTerminal;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const NAME: &str = "heavy";
const JOBS_VAR: &str = "CARGO_BUILD_JOBS";
/// The kinds of turn a step has, for what it runs; `off` takes none.
pub const VAR: &str = "OBSERVATORY_HEAVY";
const WAIT_VAR: &str = "OBSERVATORY_HEAVY_WAIT";
const WAIT_MIN: u64 = 20;
/// "Try again later" (sysexits' EX_TEMPFAIL): the command never ran.
pub const GAVE_UP: i32 = 75;
const LOOK_EVERY: Duration = Duration::from_millis(500);
const SAY_EVERY: Duration = Duration::from_secs(60);
/// How long a step with no other under way waits for memory.
const ALONE_WAIT: Duration = Duration::from_secs(5 * 60);

const USAGE: &str = "usage: observatory heavy [--kind build|app|test|start] [--wait MINUTES] -- <command>\n\
    Runs the command when it's its turn: full builds and test runs go one or two at a time on a machine.\n\
    --kind start is for a server or a browser: it waits until there's memory, and has no turn.\n\
    observatory heavy --as-needed -- <command> waits only if the command is a test run, a server or a browser.\n\
    With no command, lists what has a turn and what waits. OBSERVATORY_HEAVY=off runs things straight away.";

pub fn cli_entry(args: &[String]) -> Option<i32> {
    (args.first().map(String::as_str) == Some(NAME)).then(|| run(&args[1..]))
}

#[derive(Debug, PartialEq)]
pub struct Ask {
    pub kind: Kind,
    /// Find the kind from the command.
    pub as_needed: bool,
    pub wait: Duration,
    pub command: Vec<String>,
}

pub fn parse(args: &[String], wait_env: Option<&str>) -> Result<Ask, String> {
    let minutes = |s: &str| {
        s.parse::<u64>()
            .map(|m| Duration::from_secs(m.saturating_mul(60)))
            .map_err(|_| format!("{s} isn't a number of minutes"))
    };
    let mut ask = Ask {
        kind: Kind::Build,
        as_needed: false,
        // A bad variable is no reason to fail a build.
        wait: wait_env
            .and_then(|v| minutes(v).ok())
            .unwrap_or(Duration::from_secs(WAIT_MIN * 60)),
        command: Vec::new(),
    };
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let mut value = || it.next().ok_or(format!("{a} needs a value"));
        match a.as_str() {
            "--kind" => {
                let v = value()?;
                ask.kind = Kind::parse(v).ok_or(format!("there's no kind {v}"))?;
            }
            "--as-needed" => ask.as_needed = true,
            "--wait" => ask.wait = minutes(value()?)?,
            "--" => {
                ask.command = it.cloned().collect();
                break;
            }
            _ => return Err(format!("unknown option {a}")),
        }
    }
    Ok(ask)
}

/// Whether a step within one whose turns are `has` needs no turn itself.
/// A test run may still wait there for a build's turn, or the app's, so neither
/// of those ever waits for a test run's: that way round they'd wait for each
/// other. Nothing within a step waits to start: the memory is the step's.
pub fn covered(has: Option<&str>, kind: Kind) -> bool {
    let by: &[Kind] = match kind {
        Kind::Build => &[Kind::Build],
        Kind::App => &[Kind::App],
        Kind::Test => &[Kind::Test, Kind::App, Kind::Build],
        Kind::Start => &Kind::ALL,
    };
    has.is_some_and(|v| {
        v.split(',')
            .any(|k| k == "off" || k == "0" || by.iter().any(|b| b.name() == k))
    })
}

/// How many of a kind go at once on a machine with this much memory.
pub fn turns_for(kind: Kind, memory: Option<&Memory>, linux: bool) -> usize {
    match kind {
        Kind::App | Kind::Start => 1,
        Kind::Build | Kind::Test => {
            let one = linux && kind == Kind::Build;
            if !one && memory.is_some_and(|m| m.total >= 24 * GB) {
                2
            } else {
                1
            }
        }
    }
}

/// Under this much available, memory is low. machineLoad.ts has the same rule as
/// `memoryFloor`; the tests of both use the same machines.
pub fn memory_floor(m: &Memory) -> u64 {
    // A quarter at most, or a small machine would always be low.
    let floor = (m.total / 10).clamp(3 * GB / 2, 4 * GB).min(m.total / 4);
    if m.swap_total > 0 && m.swap_free < m.swap_total / 10 {
        floor * 2
    } else {
        floor
    }
}

pub fn gb(bytes: u64) -> String {
    let n = bytes as f64 / GB as f64;
    if n < 9.95 {
        format!("{:.1} GB", n).replace(".0 GB", " GB")
    } else {
        format!("{n:.0} GB")
    }
}

/// Whether the disk a build writes to is too full for one. Nobody waits for
/// that: it doesn't come back by itself, and a build on another disk behind
/// this one in line would wait for it too.
pub fn disk_low(free: Option<u64>, machine: &str) -> Option<String> {
    let free = free.filter(|f| *f < 5 * GB)?;
    Some(format!("disk is low on {machine} ({} free)", gb(free)))
}

/// The folders a build writes to: what it's told (`--target-dir`, cargo's own
/// variables), else the checkout's `target`, which may be a link to another
/// disk, else the folder it runs in. One set in a cargo config isn't seen.
pub fn output_folders(
    cwd: &Path,
    command: &[String],
    var: impl Fn(&str) -> Option<String>,
) -> Vec<PathBuf> {
    let vars = [
        "CARGO_BUILD_BUILD_DIR",
        "CARGO_TARGET_DIR",
        "CARGO_BUILD_TARGET_DIR",
    ];
    let mut dirs: Vec<PathBuf> = vars
        .iter()
        .filter_map(|v| var(v).filter(|d| !d.is_empty()))
        .map(|d| cwd.join(d))
        .collect();
    for (i, a) in command.iter().enumerate() {
        let next = || command.get(i + 1).map(String::as_str);
        let dir = a.strip_prefix("--target-dir=");
        if let Some(d) = dir.or_else(|| next().filter(|_| a == "--target-dir")) {
            dirs.push(cwd.join(d));
        }
    }
    if dirs.is_empty() {
        let top = cwd.ancestors().position(|d| d.join(".git").exists());
        let mut up = cwd.ancestors().take(top.unwrap_or(0) + 1);
        dirs.push(
            up.find(|d| d.join("target").is_dir())
                .map_or_else(|| cwd.to_path_buf(), |d| d.join("target")),
        );
    }
    // One not made yet is made in the nearest folder there is.
    dirs.iter()
        .filter_map(|dir| dir.ancestors().find(|d| d.exists()))
        .map(Path::to_path_buf)
        .collect()
}

/// What the machine is short of for one more step, with `others` under way
/// and after waiting `waited` already.
pub fn short(
    memory: Option<&Memory>,
    others: usize,
    waited: Duration,
    linux_build: bool,
    machine: &str,
) -> Option<String> {
    let Some(m) = memory else {
        return linux_build.then(|| format!("memory can't be read on {machine}"));
    };
    // On Linux a single build can thrash the machine indefinitely. Keep
    // the reserve even after ALONE_WAIT, scaled down for small hosts.
    let reserve = if linux_build {
        (6 * GB).min(m.total / 4)
    } else {
        0
    };
    let need = memory_floor(m).max(reserve) + if others > 0 { 2 * GB } else { 0 };
    // With no other step to finish, waiting may free nothing.
    if m.available >= need || (!linux_build && others == 0 && waited >= ALONE_WAIT) {
        return None;
    }
    Some(low(m, machine))
}

fn low(m: &Memory, machine: &str) -> String {
    format!(
        "memory is low on {machine} ({} of {} free)",
        gb(m.available),
        gb(m.total)
    )
}

/// The same for a test run, a server or a browser, with what may still be
/// `growing`: 2 GB for a build or a test run under way, as above, and 1 GB
/// for each server or browser just started. It never goes for having waited.
pub fn short_of_room(
    memory: Option<&Memory>,
    (steps, starts): (usize, usize),
    machine: &str,
) -> Option<String> {
    let m = memory?;
    let more = if steps > 0 { 2 * GB } else { 0 } + starts as u64 * GB;
    // A quarter at most, or a small machine would never have it.
    let need = memory_floor(m) + more.min(m.total / 4);
    (m.available < need).then(|| low(m, machine))
}

fn steps(by: &[Step]) -> String {
    by.iter()
        .map(|s| format!("{} in {}", s.what, s.place))
        .collect::<Vec<_>>()
        .join(", ")
}

/// Why it's waiting, in a line.
pub fn waiting_line(look: &Look, machine: &str) -> String {
    match look {
        Look::Yours(_) => String::new(),
        Look::Short(why) => format!("waiting: {why}"),
        Look::Taken { by, ahead } => {
            let mut line = match by.len() {
                0 => "waiting for a turn".to_string(),
                1 => format!(
                    "waiting: a heavy step is running on {machine} ({})",
                    steps(by)
                ),
                n => format!(
                    "waiting: {n} heavy steps are running on {machine} ({})",
                    steps(by)
                ),
            };
            if *ahead > 0 {
                line.push_str(&format!(", {ahead} ahead in line"));
            }
            line
        }
    }
}

/// Wait for a turn, at most `wait`; `say` gets a line when it starts to,
/// when the reason changes, and every minute. Err is the last reason.
pub fn wait_for_turn(
    ticket: &Ticket,
    wait: Duration,
    machine: &str,
    turns: usize,
    mut short: impl FnMut(usize, Duration) -> Option<String>,
    mut say: impl FnMut(&str),
) -> std::io::Result<Result<Turn, String>> {
    let start = Instant::now();
    let mut said: Option<(String, Instant)> = None;
    loop {
        let look = ticket.look(turns, |others| short(others, start.elapsed()))?;
        if let Look::Yours(turn) = look {
            if said.is_some() {
                say(&format!("its turn, after {} s", start.elapsed().as_secs()));
            }
            return Ok(Ok(turn));
        }
        let line = waiting_line(&look, machine);
        if start.elapsed() >= wait {
            return Ok(Err(line));
        }
        if said
            .as_ref()
            .is_none_or(|(l, at)| *l != line || at.elapsed() >= SAY_EVERY)
        {
            say(&line);
            said = Some((line, Instant::now()));
        }
        std::thread::sleep(LOOK_EVERY.min(wait.saturating_sub(start.elapsed())));
    }
}

/// How many jobs cargo gets in a guarded build that doesn't say (`-j` still
/// wins). Its own default is one per core, and that many compilers can outgrow
/// the memory there was when the build got its turn.
pub fn cargo_jobs(guarded: bool, set: Option<&str>) -> Option<&'static str> {
    (guarded && set.is_none_or(|v| v.trim().is_empty())).then_some("2")
}

/// "cargo test" of `/usr/bin/cargo +1.98 test --locked`.
pub fn title(command: &[String]) -> String {
    let name = |s: &String| s.rsplit('/').next().unwrap_or(s).to_string();
    let mut words = command.iter().take(1).map(name).collect::<Vec<_>>();
    words.extend(
        command
            .iter()
            .skip(1)
            // Nor the code in `node -e`.
            .filter(|a| !a.starts_with(['-', '+']) && !a.contains(char::is_whitespace))
            .take(2)
            .map(name),
    );
    // Cargo's one word says it; `npm run tauri` needs both.
    words.truncate(if words.first().is_some_and(|w| w == "cargo") {
        2
    } else {
        3
    });
    words.join(" ")
}

/// The checkout `cwd` is in, by name, or its own.
fn place(cwd: &Path) -> String {
    let top = cwd.ancestors().find(|d| d.join(".git").exists());
    top.unwrap_or(cwd)
        .file_name()
        .map_or_else(|| "/".into(), |n| n.to_string_lossy().into_owned())
}

fn list() -> i32 {
    let s = turns::state(&turns::dir());
    if s.running.is_empty() && s.waiting.is_empty() {
        println!("No heavy steps on this machine.");
    }
    for (what, list) in [("running", &s.running), ("waiting", &s.waiting)] {
        for x in list {
            let mins = turns::now_ms().saturating_sub(x.since) / 60_000;
            println!(
                "{what}  {} in {} (pid {}, {mins} min)",
                x.what, x.place, x.pid
            );
        }
    }
    0
}

/// This process becomes the command: its PID, signals, keys and exit code are
/// the command's own, and nothing of ours is left to hold a turn.
fn become_command(command: &[String], vars: &[(&str, &str)]) -> i32 {
    let err = std::process::Command::new(&command[0])
        .args(&command[1..])
        .envs(vars.iter().copied())
        .exec();
    eprintln!("observatory: couldn't run {}: {err}", command[0]);
    127
}

fn run(args: &[String]) -> i32 {
    if args
        .first()
        .is_some_and(|a| matches!(a.as_str(), "-h" | "--help" | "help"))
    {
        println!("{USAGE}");
        return 0;
    }
    let env = std::env::var(WAIT_VAR).ok();
    let mut ask = match parse(args, env.as_deref()) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("observatory heavy: {e}\n{USAGE}");
            return 2;
        }
    };
    if ask.command.is_empty() {
        return list();
    }
    let has = std::env::var(VAR).ok().filter(|v| !v.is_empty());
    let cwd = std::env::current_dir().unwrap_or_default();
    if ask.as_needed {
        let at = At {
            dir: cwd.clone(),
            terminal: std::io::stdin().is_terminal(),
        };
        match sort::sort(&ask.command, &at) {
            Some(kind) if !covered(has.as_deref(), kind) => ask.kind = kind,
            _ => return become_command(&ask.command, &[]),
        }
    }
    if covered(has.as_deref(), ask.kind) {
        if ask.kind == Kind::Start {
            return become_command(&ask.command, &[]);
        }
        let has = has.as_deref().unwrap_or_default();
        return run_command(&ask.command, &[(VAR, has)], None, false);
    }
    let now_has = has.map_or_else(
        || ask.kind.name().to_string(),
        |h| format!("{h},{}", ask.kind.name()),
    );
    let step = Step {
        pid: std::process::id(),
        what: match ask.kind {
            Kind::App => "the sandbox app".into(),
            _ => title(&ask.command),
        },
        place: place(&cwd),
        since: turns::now_ms(),
    };
    let machine = crate::serve::machines::here();
    let linux = cfg!(target_os = "linux");
    let guarded = linux && ask.kind == Kind::Build;
    let turns = turns_for(ask.kind, super::memory().as_ref(), linux);
    let out = output_folders(&cwd, &ask.command, |v| std::env::var(v).ok());
    // Tests and servers write little; the disk is a build's to fill.
    let light = matches!(ask.kind, Kind::Test | Kind::Start);
    let no_disk = || {
        if light {
            return None;
        }
        let free = |d: &PathBuf| super::disk(&d.to_string_lossy()).map(|d| d.free);
        disk_low(out.iter().filter_map(free).min(), &machine)
    };
    // As it was typed, unless it's a page of code.
    let mut typed = ask.command.clone();
    if ask.as_needed {
        // The stand-in for `npm` gave its whole path.
        typed[0] = typed[0].rsplit('/').next().unwrap_or_default().to_string();
    }
    let shown = Some(typed.join(" "))
        .filter(|c| !c.contains('\n'))
        .unwrap_or_else(|| title(&ask.command));
    let refuse = |why: &str| {
        eprintln!(
            "observatory: {why}. `{shown}` didn't run. Free some space first; {VAR}=off runs it all the same."
        );
        GAVE_UP
    };
    if let Some(why) = no_disk() {
        return refuse(&why);
    }
    let got = Ticket::take(&turns::dir(), ask.kind, step).and_then(|ticket| {
        wait_for_turn(
            &ticket,
            ask.wait,
            &machine,
            turns,
            |others, waited| {
                let memory = super::memory();
                if light {
                    let growing = turns::growing(&turns::dir(), turns::now_ms());
                    return short_of_room(memory.as_ref(), growing, &machine);
                }
                short(memory.as_ref(), others, waited, guarded, &machine)
            },
            |line| eprintln!("observatory: {line}"),
        )
    });
    let turn = match got {
        Ok(Ok(turn)) => Some(turn),
        Ok(Err(why)) => {
            eprintln!(
                "observatory: gave up after {} min, still {why}. `{shown}` didn't run. Try again later; {VAR}=off skips the line.",
                ask.wait.as_secs() / 60
            );
            return GAVE_UP;
        }
        Err(e) if guarded => {
            eprintln!("observatory: could not reserve a build turn: {e}. Try again later.");
            return GAVE_UP;
        }
        // The turns can't be kept (a read-only home, say): no reason not to build.
        Err(e) => {
            eprintln!("observatory: running without a turn: {e}");
            None
        }
    };
    // The builds before it may have filled the disk.
    if let Some(why) = no_disk() {
        return refuse(&why);
    }
    let mut vars = vec![(VAR, now_has.as_str())];
    if ask.kind == Kind::Start {
        drop(turn);
        return become_command(&ask.command, &vars);
    }
    let set = std::env::var(JOBS_VAR).ok();
    vars.extend(cargo_jobs(guarded, set.as_deref()).map(|n| (JOBS_VAR, n)));
    // Only a build lends its turn: the sandbox app can start a daemon that
    // outlives it, which would keep the app's.
    run_command(&ask.command, &vars, turn, guarded)
}

/// Where the command starts in `words`, whose first is `observatory`, when
/// they're `observatory heavy … -- <command>`: the guards judge that one.
pub fn command_in<S: AsRef<str>>(words: &[S]) -> Option<usize> {
    let word = |i: usize| words.get(i).map(AsRef::as_ref);
    if word(0)?.rsplit('/').next() != Some("observatory") || word(1) != Some(NAME) {
        return None;
    }
    let at = words.iter().position(|w| w.as_ref() == "--")? + 1;
    (at < words.len()).then_some(at)
}

/// A command's words with the `observatory heavy … --` before its program
/// taken out: one after `nebula` is only what that was given to say.
pub fn past_turn(mut words: Vec<String>) -> Vec<String> {
    let nebula = |w: &String| w.rsplit('/').next() == Some("nebula");
    while let Some((at, n)) = (0..words.iter().position(nebula).unwrap_or(words.len()))
        .find_map(|i| Some((i, command_in(&words[i..])?)))
    {
        words.drain(at..at + n);
    }
    words
}
