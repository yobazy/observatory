// The commands a thread types, through the names on its PATH and the real
// CLI: what holds a turn, what doesn't, and what comes back from them.
#![cfg(target_os = "linux")]

use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

struct Fixture(PathBuf);

impl Fixture {
    /// `real` holds stand-ins for npm and cargo: a script's text is run by sh.
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("obs-room-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for d in ["bin", "real"] {
            std::fs::create_dir_all(dir.join(d)).unwrap();
        }
        let put = |file: &str, text: &str| {
            let path = dir.join(file);
            std::fs::write(&path, text).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        };
        let app = "\"$here/observatory\"";
        put(
            "bin/observatory-js",
            &include_str!("../src/load/js-shim.sh").replace("@APP@", app),
        );
        put(
            "bin/cargo",
            &include_str!("../src/load/cargo-shim.sh").replace("@APP@", app),
        );
        symlink("observatory-js", dir.join("bin/npm")).unwrap();
        symlink(
            env!("CARGO_BIN_EXE_observatory"),
            dir.join("bin/observatory"),
        )
        .unwrap();
        // `npm test` and `npm run dev` run $TEST and $DEV.
        put(
            "real/npm",
            "#!/bin/sh\ncase $* in test) exec sh -c \"$TEST\" ;; *) exec sh -c \"$DEV\" ;; esac\n",
        );
        put("real/cargo", "#!/bin/sh\necho \"cargo $*\"\n");
        std::fs::write(
            dir.join("package.json"),
            r#"{"scripts":{"test":"vitest run","dev":"vite"}}"#,
        )
        .unwrap();
        Self(dir)
    }

    fn command(&self, program: &str, args: &[&str]) -> Command {
        let mut c = Command::new(self.0.join("bin").join(program));
        let (bin, real) = (self.0.join("bin"), self.0.join("real"));
        let path = format!("{}:{}:/usr/bin:/bin", bin.display(), real.display());
        c.args(args)
            .current_dir(&self.0)
            .env("PATH", path)
            .env("OBSERVATORY_SERVE_DIR", &bin)
            .env("OBSERVATORY_TURNS_DIR", self.0.join("turns"))
            .env("OBSERVATORY_HEAVY_WAIT", "0")
            .env("TEST", "true")
            .env("DEV", "true")
            .env_remove("OBSERVATORY_HEAVY")
            .env_remove("OBSERVATORY_BUILD_FD");
        c
    }

    fn turns(&self) -> String {
        let out = self.command("observatory", &["heavy"]).output().unwrap();
        String::from_utf8(out.stdout).unwrap()
    }

    fn ready(&self) -> String {
        let path = self.0.join("ready");
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let text = std::fs::read_to_string(&path).unwrap_or_default();
            if text.ends_with('\n') {
                let _ = std::fs::remove_file(&path);
                return text.trim().to_string();
            }
            assert!(Instant::now() < deadline, "it never started");
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn stop(mut child: Child) {
    child.kill().unwrap();
    child.wait().unwrap();
}

#[test]
fn a_dev_server_is_the_process_that_was_started_and_holds_no_turn() {
    let f = Fixture::new("server");
    let mut dev = f.command("npm", &["run", "dev"]);
    dev.env("DEV", "echo $$ $OBSERVATORY_HEAVY >ready; exec sleep 30");
    let server = dev.spawn().unwrap();
    assert_eq!(f.ready(), format!("{} start", server.id()));
    assert_eq!(f.turns(), "No heavy steps on this machine.\n");
    let build = f.command("cargo", &["test"]).status().unwrap();
    assert_eq!(build.code(), Some(0));
    stop(server);
}

#[test]
fn a_test_run_holds_a_turn_and_starts_what_it_likes() {
    let f = Fixture::new("nested");
    let mut test = f.command("npm", &["test"]);
    // Its server and a second test run go at once, its cargo in a build's turn.
    test.env("DEV", "echo server; npm test")
        .env("TEST", "[ -n \"$IN\" ] && exec echo inner; export IN=1; observatory heavy; npm run dev; cargo test; read -r line; echo \"$line\"; exit 9")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped());
    let mut child = test.spawn().unwrap();
    std::io::Write::write_all(&mut child.stdin.take().unwrap(), b"typed\n").unwrap();
    let out = child.wait_with_output().unwrap();
    let text = String::from_utf8(out.stdout).unwrap();
    let mut lines = text.lines();
    let first = lines.next().unwrap();
    assert!(first.starts_with("running  npm test in "), "{first}");
    let rest: Vec<&str> = lines.collect();
    assert_eq!(rest, ["server", "inner", "cargo test", "typed"]);
    assert_eq!(out.status.code(), Some(9));
    assert_eq!(f.turns(), "No heavy steps on this machine.\n");
}

#[test]
fn a_test_run_with_no_turn_to_have_gives_up_having_run_nothing() {
    let f = Fixture::new("gives-up");
    // One or two at a time, by the machine's memory: a third never goes.
    let mut held = Vec::new();
    let refused = loop {
        let mut test = f.command("npm", &["test"]);
        test.env("TEST", "echo $$ >ready; exec sleep 30");
        let mut child = test.stderr(Stdio::piped()).spawn().unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while child.try_wait().unwrap().is_none() && !f.0.join("ready").exists() {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(20));
        }
        if child.try_wait().unwrap().is_some() {
            break child.wait_with_output().unwrap();
        }
        held.push((child, f.ready()));
        assert!(held.len() < 3, "a third test run started");
    };
    let said = String::from_utf8(refused.stderr).unwrap();
    assert_eq!(refused.status.code(), Some(75), "{said}");
    assert!(said.contains("gave up after 0 min, still waiting: "));
    assert!(said.contains("`npm test` didn't run. Try again later"));
    // Quick commands, servers and a skipped line don't wait for them.
    for (args, heavy) in [
        (&["run", "lint"][..], ""),
        (&["run", "dev"], ""),
        (&["test"], "off"),
    ] {
        let mut c = f.command("npm", args);
        assert!(c
            .env("OBSERVATORY_HEAVY", heavy)
            .status()
            .unwrap()
            .success());
    }
    // A signal to the one that was started reaches the tests.
    for (mut child, pid) in held {
        let id = child.id().to_string();
        assert!(Command::new("kill").arg(&id).status().unwrap().success());
        assert_eq!(child.wait().unwrap().code(), Some(128 + 15));
        assert!(!PathBuf::from(format!("/proc/{pid}")).exists());
    }
    let again = f.command("npm", &["test"]).status().unwrap();
    assert_eq!(again.code(), Some(0));
}
