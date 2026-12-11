use super::*;
use std::os::unix::fs::PermissionsExt;

fn cli(id: &str) -> &'static Cli {
    cli_by_id(id).unwrap()
}

#[test]
fn a_version_is_read_from_each_clis_own_output() {
    assert_eq!(
        parse_version("2.1.340 (Claude Code)\n").as_deref(),
        Some("2.1.340")
    );
    assert_eq!(parse_version("codex-cli 0.46.0").as_deref(), Some("0.46.0"));
    assert_eq!(parse_version("v1.0.3\n").as_deref(), Some("1.0.3"));
    assert_eq!(
        parse_version("opencode 0.15.0-beta.2 (abc)").as_deref(),
        Some("0.15.0-beta.2")
    );
    assert_eq!(parse_version("2.1.340-").as_deref(), Some("2.1.340"));
    // A date or a two-part number isn't a version; the first real one is.
    assert_eq!(
        parse_version("node 22.1 then 1.2.3").as_deref(),
        Some("1.2.3")
    );
    assert_eq!(parse_version("build 10.2.3.4.5").as_deref(), Some("10.2.3"));
    assert_eq!(parse_version("Unknown option --version"), None);
    assert_eq!(parse_version(""), None);
}

#[test]
fn versions_compare_by_number_and_a_prerelease_comes_first() {
    assert!(is_newer("2.1.341", "2.1.340"));
    assert!(is_newer("2.10.0", "2.9.9"));
    assert!(!is_newer("2.1.340", "2.1.340"));
    assert!(!is_newer("2.1.339", "2.1.340"));
    assert!(is_newer("1.0.0", "1.0.0-beta.3"));
    assert!(!is_newer("1.0.0-beta.3", "1.0.0"));
    assert!(is_newer("1.0.0-beta.10", "1.0.0-beta.9"));
}

#[test]
fn an_npm_install_updates_through_the_package_manager_it_came_from() {
    let npm = plan(
        cli("codex"),
        "0.46.0",
        "/opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js",
    );
    assert_eq!(
        npm,
        Plan::new(
            "npm",
            &["npm", "install", "-g", "@openai/codex@latest"],
            true
        )
    );
    let pnpm = plan(
        cli("pi"),
        "0.9.0",
        "/Users/me/Library/pnpm/global/5/node_modules/@mariozechner/pi-coding-agent/dist/cli.js",
    );
    assert_eq!(
        pnpm.words.join(" "),
        "pnpm add -g @mariozechner/pi-coding-agent@latest"
    );
    let bun = plan(
        cli("opencode"),
        "1.0.0",
        "/Users/me/.bun/install/global/node_modules/opencode-ai/bin/opencode",
    );
    assert_eq!(bun.words.join(" "), "bun add -g opencode-ai@latest");
    // An unscoped package whose path also passes through a nested dependency.
    let nested = plan(
        cli("opencode"),
        "1.0.0",
        "/usr/local/lib/node_modules/opencode-ai/node_modules/opencode-darwin-arm64/bin/opencode",
    );
    assert_eq!(nested.words.join(" "), "npm install -g opencode-ai@latest");
}

#[test]
fn a_homebrew_install_upgrades_its_own_formula_or_cask_only() {
    let cask = plan(
        cli("claude"),
        "2.1.340",
        "/opt/homebrew/Caskroom/claude-code/2.1.340/claude",
    );
    assert_eq!(
        cask,
        Plan::new("brew", &["brew", "upgrade", "--cask", "claude-code"], true)
    );
    let formula = plan(
        cli("codex"),
        "0.130.0",
        "/usr/local/Cellar/codex/0.130.0/bin/codex",
    );
    assert_eq!(formula.words.join(" "), "brew upgrade codex");
    // A version manager's shim resolves into its own keg: not the CLI's to upgrade.
    let shim = plan(
        cli("codex"),
        "0.130.0",
        "/opt/homebrew/Cellar/mise/2026.1.0/bin/mise",
    );
    assert_eq!(shim.words.join(" "), "codex update");
}

#[test]
fn a_native_install_uses_the_clis_own_updater_where_it_has_one() {
    let claude = plan(
        cli("claude"),
        "2.1.340",
        "/Users/me/.local/share/claude/versions/2.1.340",
    );
    assert_eq!(claude, Plan::new("own", &["claude", "update"], true));
    let opencode = plan(cli("opencode"), "1.0.3", "/Users/me/.opencode/bin/opencode");
    assert_eq!(opencode.words.join(" "), "opencode upgrade");
    // Codex before 0.126.0 would read "update" as a prompt: shown, never run.
    let old = plan(cli("codex"), "0.125.9", "/usr/local/bin/codex");
    assert_eq!(
        old,
        Plan::new(
            "manual",
            &["npm", "install", "-g", "@openai/codex@latest"],
            false
        )
    );
    let new = plan(cli("codex"), "0.126.0", "/usr/local/bin/codex");
    assert_eq!(new.words.join(" "), "codex update");
    // Pi has no updater of its own.
    let pi = plan(cli("pi"), "0.9.0", "/usr/local/bin/pi");
    assert!(!pi.runnable);
    assert_eq!(
        pi.words.join(" "),
        "npm install -g @mariozechner/pi-coding-agent@latest"
    );
}

#[test]
fn opencode_2_is_looked_up_and_installed_as_its_new_package() {
    assert_eq!(package_for(cli("opencode"), "1.9.9"), "opencode-ai");
    assert_eq!(package_for(cli("opencode"), "2.0.0"), "@opencode/cli");
    assert_eq!(
        package_for(cli("claude"), "2.0.0"),
        "@anthropic-ai/claude-code"
    );
}

#[test]
fn output_loses_colour_codes_and_keeps_a_redrawn_lines_last_frame() {
    let raw = "\u{1b}[32madded\u{1b}[0m 3 packages\n⠋ fetching\r⠙ fetching\r⠹ done   \nx\u{1b}[999Dy\n\u{1b}]0;title\u{7}end\n\n";
    assert_eq!(plain_output(raw), "added 3 packages\n⠹ done\ny\nend");
    // A short move left only nudges within the line.
    assert_eq!(plain_output("ab\u{1b}[2Dc"), "abc");
}

struct Bin(PathBuf);

impl Bin {
    fn new(name: &str) -> Bin {
        let dir = std::env::temp_dir().join(format!(
            "observatory-agent-cli-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Bin(dir)
    }
    fn script(&self, name: &str, body: &str) {
        let p = self.0.join(name);
        std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        // Another test thread forking while the file was open for writing
        // holds it open a moment, and running it then fails with "text file
        // busy". Wait until it runs.
        for _ in 0..50 {
            match Command::new(&p).arg("--version").output() {
                Err(e) if e.raw_os_error() == Some(26) => {
                    std::thread::sleep(Duration::from_millis(20))
                }
                _ => break,
            }
        }
    }
    fn path(&self) -> String {
        self.0.to_string_lossy().into_owned()
    }
}

impl Drop for Bin {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// A fake `claude` that moves to 2.1.341 once `claude update` has run, and a
/// fake `npm` whose registry says 2.1.341.
fn fake_claude(bin: &Bin, update_body: &str) {
    let flag = bin.0.join("updated");
    let flag = flag.display();
    bin.script(
        "claude",
        &format!(
            "if [ \"$1\" = update ]; then {update_body}; fi\nif [ -f {flag} ]; then echo '2.1.341 (Claude Code)'; else echo '2.1.340 (Claude Code)'; fi"
        ),
    );
    bin.script(
        "npm",
        "[ \"$1 $2 $3\" = 'view @anthropic-ai/claude-code version' ] && echo 2.1.341",
    );
}

#[test]
fn a_check_lists_only_installed_clis_with_the_newest_release() {
    let bin = Bin::new("check");
    fake_claude(&bin, "exit 0");
    assert_eq!(
        check(&bin.path()),
        vec![CliVersion {
            id: "claude",
            name: "Claude Code",
            installed: "2.1.340".into(),
            latest: Some("2.1.341".into()),
            newer: true,
            command: "claude update".into(),
            runnable: true,
            how: "own",
            error: None,
        }]
    );
}

#[test]
fn an_update_streams_its_output_and_reads_the_new_version() {
    let bin = Bin::new("update");
    let flag = bin.0.join("updated");
    fake_claude(
        &bin,
        &format!(
            "echo 'Checking for updates'; echo 'Updated to 2.1.341'; : > {}; exit 0",
            flag.display()
        ),
    );
    let mut lines = Vec::new();
    let done = update("claude", &bin.path(), |l| lines.push(l.to_string())).unwrap();
    assert_eq!(
        done,
        CliUpdated {
            ok: true,
            command: "claude update".into(),
            output: "Checking for updates\nUpdated to 2.1.341".into(),
            version: Some("2.1.341".into()),
        }
    );
    assert_eq!(lines.last().map(String::as_str), Some("Updated to 2.1.341"));
}

#[test]
fn an_update_that_fails_or_leaves_the_version_where_it_was_says_so() {
    let bin = Bin::new("fails");
    fake_claude(&bin, "echo 'Error: EACCES: permission denied' >&2; exit 1");
    let failed = update("claude", &bin.path(), |_| {}).unwrap();
    assert!(!failed.ok);
    assert_eq!(failed.output, "Error: EACCES: permission denied");
    assert_eq!(failed.version.as_deref(), Some("2.1.340"));

    let stuck = Bin::new("stuck");
    fake_claude(&stuck, "echo 'Already up to date on stable'; exit 0");
    let same = update("claude", &stuck.path(), |_| {}).unwrap();
    assert!(!same.ok);
    assert_eq!(
        same.output,
        "Already up to date on stable\n\nClaude Code still reports 2.1.340 afterwards."
    );
}

#[test]
fn an_update_that_hangs_is_stopped() {
    let bin = Bin::new("hangs");
    bin.script(
        "slow",
        "[ -n \"$1\" ] && exit 0; echo started; while :; do :; done",
    );
    let words = vec!["slow".to_string()];
    let (ok, output) = run_streaming(&words, &bin.path(), Duration::from_secs(1), |_| {});
    assert!(!ok);
    assert_eq!(output, "started\n\nStopped after 1s without finishing.");
}

#[test]
fn long_output_keeps_its_end_where_the_failure_is() {
    let bin = Bin::new("loud");
    bin.script(
        "loud",
        "[ -n \"$1\" ] && exit 0; i=0; while [ $i -lt 3000 ]; do echo \"line $i of a long build log that goes on\"; i=$((i+1)); done; echo 'npm error the real reason'; exit 1",
    );
    let words = vec!["loud".to_string()];
    let mut last = String::new();
    let (ok, output) = run_streaming(&words, &bin.path(), Duration::from_secs(30), |l| {
        last = l.to_string()
    });
    assert!(!ok);
    assert!(output.starts_with('…'), "{}", &output[..40]);
    assert!(
        output.ends_with("line 2999 of a long build log that goes on\nnpm error the real reason")
    );
    assert_eq!(last, "npm error the real reason");
}

#[test]
fn a_finished_update_isnt_held_up_by_something_it_left_running() {
    let bin = Bin::new("lingers");
    // The background sleep keeps the script's output open after it exits.
    bin.script(
        "lingers",
        "[ -n \"$1\" ] && exit 0; /bin/sleep 4 & echo started; exit 0",
    );
    let words = vec!["lingers".to_string()];
    let began = Instant::now();
    let (ok, output) = run_streaming(&words, &bin.path(), Duration::from_secs(3), |_| {});
    assert!(ok, "{output}");
    assert_eq!(output, "started");
    assert!(began.elapsed() < Duration::from_secs(2));
}

#[test]
fn an_update_that_finds_the_newest_release_already_installed_hasnt_failed() {
    // Claude Code updates itself in the background: by the click it can
    // already be on the release the card offered.
    let bin = Bin::new("current");
    fake_claude(&bin, "echo 'Claude Code is up to date'; exit 0");
    std::fs::write(bin.0.join("updated"), "").unwrap();
    let done = update("claude", &bin.path(), |_| {}).unwrap();
    assert_eq!(
        done,
        CliUpdated {
            ok: true,
            command: "claude update".into(),
            output: "Claude Code is up to date".into(),
            version: Some("2.1.341".into()),
        }
    );
}

#[test]
fn a_cli_that_isnt_installed_or_cant_be_run_by_the_app_isnt_updated() {
    let bin = Bin::new("none");
    assert_eq!(
        update("claude", &bin.path(), |_| {}),
        Err("Claude Code isn't installed.".into())
    );
    assert_eq!(
        update("nope", &bin.path(), |_| {}),
        Err("No agent CLI called nope".into())
    );
    bin.script("pi", "echo 0.9.0");
    assert_eq!(
        update("pi", &bin.path(), |_| {}),
        Err(
            "Run npm install -g @mariozechner/pi-coding-agent@latest yourself to update Pi.".into()
        )
    );
}
