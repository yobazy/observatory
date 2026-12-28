//! The cargo on a thread's PATH, and on Linux its node, npm, npx, browsers and
//! the like (js-shim.sh). The Linux sandbox uses the same cargo.
//! A Linux run compiles in a turn, then Cargo execs our runner to release it
//! before starting the application (Tauri watches and restarts that PID).

use super::sort::{BROWSERS, RUNNERS, TOOLS};
use crate::scope_guard::quote;
use std::path::{Path, PathBuf};

const SCRIPT: &str = include_str!("cargo-shim.sh");
const JS_SCRIPT: &str = include_str!("js-shim.sh");
/// The one script; each name is a link to it. js-shim.sh knows a folder of
/// these by it.
const JS_FILE: &str = "observatory-js";

pub fn script(exe: &str) -> String {
    SCRIPT.replace("@APP@", &quote(exe))
}

/// Whether a `cargo` other than the one in `dir` is on `path`, or where it's
/// usually put: an app opened from the Dock has a short PATH, and the
/// thread's shell adds to it later.
fn has_cargo(path: &std::ffi::OsStr, home: &Path, dir: &Path) -> bool {
    std::env::split_paths(path)
        .chain([
            home.join(".cargo/bin"),
            "/opt/homebrew/bin".into(),
            "/usr/local/bin".into(),
        ])
        .any(|d| d != dir && d.join("cargo").is_file())
}

/// Put it in `dir`, for `exe`, on a machine that has cargo; take it out of
/// one that doesn't, where it would only look like it did.
pub fn install(dir: &Path, exe: &Path) -> Result<(), String> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    install_for(dir, exe, has_cargo(&path, &crate::scope_guard::home(), dir))
}

pub fn install_for(dir: &Path, exe: &Path, has: bool) -> Result<(), String> {
    let file = dir.join("cargo");
    if !has {
        return match std::fs::remove_file(&file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        };
    }
    crate::spawn_on::put_script(&file, &script(&exe.to_string_lossy()))
}

/// Put them in `dir`, for `exe`, on Linux. A Mac's threads keep their own.
pub fn install_js(dir: &Path, exe: &Path) -> Result<(), String> {
    if !cfg!(target_os = "linux") {
        return Ok(());
    }
    let home = crate::scope_guard::home();
    let path = std::env::var_os("PATH").unwrap_or_default();
    let mut dirs: Vec<PathBuf> = std::env::split_paths(&path).collect();
    dirs.extend([".bun/bin", ".local/share/pnpm", ".local/bin"].map(|d| home.join(d)));
    dirs.extend(["/usr/local/bin".into(), "/usr/bin".into()]);
    install_js_for(dir, exe, &dirs)
}

/// A name for each program that's in one of `dirs`, and none for the rest.
pub fn install_js_for(dir: &Path, exe: &Path, dirs: &[PathBuf]) -> Result<(), String> {
    let text = JS_SCRIPT
        .replace("@TOOLS@", &TOOLS.join(" "))
        .replace("@APP@", &quote(&exe.to_string_lossy()));
    crate::spawn_on::put_script(&dir.join(JS_FILE), &text)?;
    for name in RUNNERS.iter().chain(&BROWSERS).chain(&TOOLS) {
        let link = dir.join(name);
        let ours = std::fs::read_link(&link).is_ok_and(|to| to == Path::new(JS_FILE));
        let real = |d: &PathBuf| d != dir && !d.join(JS_FILE).exists() && d.join(name).is_file();
        let has = dirs.iter().any(real);
        let done = match (has, ours) {
            (true, false) => std::os::unix::fs::symlink(JS_FILE, &link),
            (false, true) => std::fs::remove_file(&link),
            _ => Ok(()),
        };
        // Two sessions starting together: the other one did it.
        if let Err(e) = done {
            use std::io::ErrorKind::{AlreadyExists, NotFound};
            if !matches!(e.kind(), AlreadyExists | NotFound) {
                return Err(e.to_string());
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};
    use std::time::Duration;

    /// A folder with the shim in `my bin`, and stand-ins for the app, the
    /// real cargo and `uname`, which all write what they do to `log`.
    struct Fake(PathBuf);
    impl Drop for Fake {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// The app: runs what's after `--` with a build's turn, to its end.
    const APP: &str = r#"#!/bin/sh
# observatory heavy
echo "app $*" >>"$LOG"
while [ "$1" != -- ]; do shift; done
shift
OBSERVATORY_BUILD_FD=7 OBSERVATORY_HEAVY=build CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS:-2} exec "$@"
"#;
    /// Cargo: a `run` with a runner in its options gives that the program.
    const CARGO: &str = r#"#!/bin/sh
echo "cargo $*" >>"$LOG"
case "$*" in *--observatory-ran*) ;; *) exit 0 ;; esac
[ -z "$FAIL" ] || exit 101
export FROM_CARGO="it's
set"
exec "$SHIM" --observatory-ran ./program 'a  b' "it's" '' 'c\d$e'
"#;
    const PROGRAM: &str = r#"#!/bin/sh
echo program >>"$LOG"
printf '%s|' "$$" "$FROM_CARGO" "${OBSERVATORY_HEAVY-none}" "${CARGO_BUILD_JOBS-none}" "$@"
exit 7
"#;

    impl Fake {
        fn new(name: &str, system: &str, app: &str) -> Fake {
            let dir = std::env::temp_dir().join(format!("obs-shim-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            let put = |file: &str, text: &str| {
                crate::spawn_on::put_script(&dir.join(file), text).unwrap();
            };
            put("app", app);
            put("real/cargo", CARGO);
            put(
                "real/flock",
                r#"#!/bin/sh
[ "$*" = "-u 7" ] || exit 1
echo "turn over" >>"$LOG"
"#,
            );
            put("real/uname", &format!("#!/bin/sh\necho {system}\n"));
            put("program", PROGRAM);
            put("my bin/observatory", "#!/bin/sh\n# observatory heavy\n");
            install_for(&dir.join("my bin"), &dir.join("app"), true).unwrap();
            Fake(dir)
        }

        fn command(&self, args: &[&str]) -> Command {
            let shim = self.0.join("my bin/cargo");
            let mut c = Command::new(&shim);
            c.args(args)
                .current_dir(&self.0)
                .env(
                    "PATH",
                    format!("{}:/usr/bin:/bin", self.0.join("real").display()),
                )
                .env("OBSERVATORY_SERVE_DIR", &self.0)
                .env("LOG", self.0.join("log"))
                .env("SHIM", &shim)
                .env_remove("FAIL")
                // This test may itself be run in a turn.
                .env_remove("OBSERVATORY_HEAVY")
                .env_remove("CARGO_BUILD_JOBS")
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            c
        }

        fn log(&self) -> Vec<String> {
            let text = std::fs::read_to_string(self.0.join("log")).unwrap_or_default();
            text.lines().map(String::from).collect()
        }

        /// Its pid, exit code, output and log. A script just written is
        /// "busy" while another test, starting a process, has it open.
        fn run(&self, vars: &[(&str, &str)], args: &[&str]) -> (u32, i32, String, Vec<String>) {
            for _ in 0..100 {
                let _ = std::fs::remove_file(self.0.join("log"));
                if let Ok(child) = self.command(args).envs(vars.iter().copied()).spawn() {
                    let pid = child.id();
                    let out = child.wait_with_output().unwrap();
                    let code = out.status.code().unwrap();
                    if !matches!(code, 2 | 126) {
                        let text = String::from_utf8(out.stdout).unwrap();
                        return (pid, code, text, self.log());
                    }
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            panic!("cargo {args:?} never ran");
        }
    }

    #[test]
    fn an_options_value_isnt_the_command() {
        let f = Fake::new("values", "Darwin", APP);
        for args in [
            &["--color", "always", "test"][..],
            &["--config", "build.jobs=2", "build"],
            &["+1.98.1", "-Z", "unstable-options", "-C", "sub", "check"],
            &["--color=always", "-q", "clippy"],
        ] {
            let said = format!("app heavy -- cargo {}", args.join(" "));
            assert_eq!(f.run(&[], args).3[0], said);
        }
        let log = f.run(&[], &["--config", "build", "fmt"]).3;
        assert_eq!(log, ["cargo --config build fmt"]);
    }

    #[test]
    fn a_linux_run_builds_in_a_turn_and_starts_its_program_after_it() {
        let f = Fake::new("run", "Linux", APP);
        let (pid, code, out, log) = f.run(&[], &["+1.98.1", "run", "--color", "always", "--"]);
        // The program, in the process that was started, with cargo's
        // environment and none of the turn's.
        assert_eq!(out, format!("{pid}|it's\nset|none|none|a  b|it's||c\\d$e|"));
        assert_eq!(code, 7);
        let config = format!(
            "--config=target.'cfg(all())'.runner=['{}','--observatory-ran']",
            f.0.join("my bin/cargo").display()
        );
        let command = format!("cargo +1.98.1 {config} run --color always --");
        assert_eq!(
            log,
            [
                format!("app heavy -- {command}"),
                command,
                "turn over".into(),
                "program".into()
            ]
        );
        // What was set before the turn is set again: the sandbox app's own.
        let vars = [("OBSERVATORY_HEAVY", "app"), ("CARGO_BUILD_JOBS", "8")];
        assert!(f.run(&vars, &["r"]).2.contains("|app|8|"));
    }

    #[test]
    fn a_run_that_doesnt_build_starts_nothing() {
        let f = Fake::new("fails", "Linux", APP);
        let (_, code, out, log) = f.run(&[("FAIL", "1")], &["run"]);
        assert_eq!((code, out.as_str()), (101, ""));
        assert!(!log.contains(&"program".to_string()));
    }

    #[test]
    fn a_run_is_cargos_own_on_a_mac_and_inside_a_builds_turn() {
        let mac = Fake::new("mac", "Darwin", APP);
        assert_eq!(mac.run(&[], &["run", "--x"]).3, ["cargo run --x"]);
        let linux = Fake::new("inside", "Linux", APP);
        for has in ["build", "app,build", "off"] {
            let log = linux.run(&[("OBSERVATORY_HEAVY", has)], &["run"]).3;
            assert_eq!(log, ["cargo run"], "{has}");
        }
    }
}
