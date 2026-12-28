// Exercise the real CLI and kernel locks, including abrupt termination. No
// daemon, project build, or access to the user's turns is needed.
#![cfg(target_os = "linux")]

use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::time::{Duration, Instant};

struct Fixture(PathBuf);

impl Fixture {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("obs-{name}-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        Self(dir)
    }

    fn command(&self) -> Command {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_observatory"));
        cmd.current_dir(&self.0)
            .env("OBSERVATORY_TURNS_DIR", &self.0)
            .env_remove("OBSERVATORY_HEAVY")
            .env_remove("CARGO_TARGET_DIR")
            .args(["heavy", "--wait", "0", "--"]);
        cmd
    }

    fn start(&self, script: &str) -> (Child, u32) {
        let mut child = self.command().args(["sh", "-c", script]).spawn().unwrap();
        let mut pid = None;
        eventually(|| {
            assert_eq!(child.try_wait().unwrap(), None, "build never started");
            pid = std::fs::read_to_string(self.0.join("ready"))
                .ok()
                .and_then(|s| s.trim().parse().ok());
            pid.is_some()
        });
        (child, pid.unwrap())
    }

    fn probe(&self) -> i32 {
        self.command().arg("true").status().unwrap().code().unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn eventually(mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while !done() {
        assert!(Instant::now() < deadline, "timed out");
        std::thread::sleep(Duration::from_millis(30));
    }
}

fn running(pid: u32) -> bool {
    let path = format!("/proc/{pid}/status");
    std::fs::read_to_string(Path::new(&path)).is_ok_and(|s| !s.contains("State:\tZ"))
}

#[test]
fn killing_the_supervisor_cannot_admit_a_second_build() {
    let f = Fixture::new("kill-build");
    let (mut wrapper, pid) = f.start("echo $$ >ready; exec sleep 15");
    assert_eq!(f.probe(), 75);
    wrapper.kill().unwrap();
    wrapper.wait().unwrap();
    if running(pid) {
        let result = f.probe();
        if running(pid) {
            let _ = Command::new("kill").arg(pid.to_string()).status();
            assert_eq!(result, 75, "the build outlived its lock");
        }
    }
    eventually(|| f.probe() == 0);
}

#[test]
fn terminating_a_build_stops_its_grandchild() {
    let f = Fixture::new("term-build");
    let (mut wrapper, pid) = f.start("sleep 15 & echo $! >ready; wait");
    assert!(Command::new("kill")
        .arg(wrapper.id().to_string())
        .status()
        .unwrap()
        .success());
    eventually(|| wrapper.try_wait().unwrap().is_some() && !running(pid));
    assert_eq!(f.probe(), 0);
}

// Exercise Cargo itself: the original PID must become the app, and a build
// in a second checkout must be able to start while that app is still up.
#[test]
fn cargo_run_takes_a_turn_only_until_the_program_starts() {
    use std::os::unix::fs::PermissionsExt;
    let f = Fixture::new("cargo-run");
    let cargo = f.0.join("cargo");
    std::fs::write(
        &cargo,
        include_str!("../src/load/cargo-shim.sh").replace("@APP@", "\"$here/observatory\""),
    )
    .unwrap();
    std::fs::set_permissions(&cargo, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::os::unix::fs::symlink(env!("CARGO_BIN_EXE_observatory"), f.0.join("observatory")).unwrap();
    std::fs::write(
        f.0.join("Cargo.toml"),
        "[package]\nname='tiny'\nversion='0.1.0'\nedition='2021'\n",
    )
    .unwrap();
    std::fs::create_dir(f.0.join("src")).unwrap();
    std::fs::write(
        f.0.join("src/main.rs"),
        r#"
fn main() {
    assert!(std::env::var_os("OBSERVATORY_HEAVY").is_none());
    assert_eq!(std::env::args().nth(1).unwrap(), "two words");
    std::fs::write("started", std::process::id().to_string()).unwrap();
    std::thread::sleep(std::time::Duration::from_secs(15));
}"#,
    )
    .unwrap();
    let mut run = Command::new(&cargo);
    run.current_dir(&f.0)
        .env("OBSERVATORY_SERVE_DIR", &f.0)
        .env("OBSERVATORY_TURNS_DIR", &f.0)
        .env("OBSERVATORY_HEAVY_WAIT", "0")
        .env_remove("OBSERVATORY_HEAVY")
        .env_remove("CARGO_TARGET_DIR")
        .env_remove("CARGO_BUILD_BUILD_DIR")
        .args(["--color", "never", "run", "--offline", "--", "two words"]);
    let (mut wrapper, _) = f.start("echo $$ >ready; exec sleep 15");
    let blocked = run.status().unwrap().code();
    assert!(Command::new("kill")
        .arg(wrapper.id().to_string())
        .status()
        .unwrap()
        .success());
    wrapper.wait().unwrap();
    assert_eq!(blocked, Some(75));
    let mut app = run.spawn().unwrap();
    eventually(|| {
        assert!(app.try_wait().unwrap().is_none());
        std::fs::read_to_string(f.0.join("started")).unwrap_or_default() == app.id().to_string()
    });
    let next = f.probe();
    app.kill().unwrap();
    app.wait().unwrap();
    assert_eq!(next, 0);
}
