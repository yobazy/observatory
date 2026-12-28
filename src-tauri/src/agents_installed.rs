//! Which agent CLIs a new task could start on here, asked before anyone
//! writes one: with none, nebula only said so once the task was sent. Asked
//! as nebula itself asks before it starts a thread (its `probe_cli`): a login
//! shell, new each time, so one just installed is found without a restart.

use crate::daemon;
use nebula_core::harness::{self, HarnessOverride};
use nebula_core::shell::{single_quote, user_shell};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::Read;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const TIMEOUT: Duration = Duration::from_secs(15);
/// Before each line of ours, as a shell's own startup can print too.
const MARK: &str = "observatory-agent:";

extern "C" {
    fn setsid() -> i32;
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentsInstalled {
    /// By nebula's own ids: "claude", "codex", "opencode".
    pub found: Vec<String>,
    /// In `~/.local/bin`, where their installers put them, but not on the PATH.
    pub off_path: Vec<String>,
    /// The file to add `~/.local/bin` to the PATH in, when it isn't on it.
    pub profile: Option<String>,
}

/// Each built-in agent and the program it runs, a changed one included.
fn programs(settings: &Value) -> Vec<(String, String)> {
    let overrides: BTreeMap<String, HarnessOverride> = settings
        .get("harnesses")
        .and_then(|h| serde_json::from_value(h.clone()).ok())
        .unwrap_or_default();
    harness::registry(&overrides, &[])
        .into_iter()
        .map(|h| (h.id, h.program.trim().to_string()))
        .filter(|(_, program)| !program.is_empty())
        .collect()
}

/// What the shell is asked: a line for each program it finds, then its PATH.
fn script(programs: &[(String, String)]) -> String {
    let mut out: String = programs
        .iter()
        .map(|(id, program)| {
            let (program, line) = (single_quote(program), single_quote(&format!("{MARK}{id}")));
            format!("command -v {program} >/dev/null 2>&1 && echo {line}; ")
        })
        .collect();
    // Through printenv: fish has PATH as a list, not one line.
    out.push_str(&format!("echo {MARK}PATH; printenv PATH"));
    out
}

/// The shell's answer; None when it didn't get to the end.
fn read_answer(
    text: &str,
    programs: &[(String, String)],
    home: &Path,
    shell: &str,
) -> Option<AgentsInstalled> {
    let mut lines = text.lines().map(str::trim);
    let mut found = Vec::new();
    for line in lines.by_ref() {
        match line.strip_prefix(MARK) {
            Some("PATH") => break,
            Some(id) => found.push(id.to_string()),
            None => {}
        }
    }
    let path = lines.next().filter(|p| !p.is_empty())?;
    let bin = home.join(".local/bin");
    let on_path = std::env::split_paths(path).any(|p| p == bin);
    let off_path = programs
        .iter()
        .filter(|(id, program)| !found.contains(id) && bin.join(program).is_file())
        .map(|(id, _)| id.clone())
        .collect();
    let profile = match shell.rsplit('/').next() {
        _ if on_path => None,
        Some("zsh") => Some("~/.zprofile".to_string()),
        Some("bash") => Some("~/.bash_profile".to_string()),
        _ => None,
    };
    Some(AgentsInstalled {
        found,
        off_path,
        profile,
    })
}

/// What `script` prints in the user's login shell; None when it takes too long.
fn ask(shell: &str, script: &str) -> Option<String> {
    let mut cmd = Command::new(shell);
    cmd.args(["-l", "-i", "-c", script])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    // A session of its own, as nebula's: an interactive shell takes over the
    // terminal it's started from, and stops whatever was running there.
    unsafe {
        cmd.pre_exec(|| {
            setsid();
            Ok(())
        });
    }
    let mut child = cmd.spawn().ok()?;
    let mut out = child.stdout.take()?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = out.read_to_end(&mut text);
        let _ = tx.send(String::from_utf8_lossy(&text).into_owned());
    });
    let until = Instant::now() + TIMEOUT;
    while child.try_wait().ok()?.is_none() {
        if Instant::now() >= until {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    // Something its startup left running may still hold the output open.
    rx.recv_timeout(Duration::from_secs(1)).ok()
}

/// The agents installed here, or None when the shell couldn't say: nebula
/// then tries the start, so nothing should be called missing.
#[tauri::command]
pub async fn agents_installed() -> Option<AgentsInstalled> {
    tauri::async_runtime::spawn_blocking(|| {
        let (shell, programs) = (user_shell(), programs(&daemon::read_settings()));
        let text = ask(&shell, &script(&programs))?;
        read_answer(&text, &programs, &dirs::home_dir()?, &shell)
    })
    .await
    .ok()
    .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("obs-agents-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(".local/bin")).unwrap();
        dir
    }

    fn two() -> Vec<(String, String)> {
        vec![
            ("claude".into(), "claude".into()),
            ("codex".into(), "codex".into()),
        ]
    }

    #[test]
    fn a_real_shell_finds_only_what_is_installed() {
        let asked = vec![
            ("here".to_string(), "ls".to_string()),
            ("gone".to_string(), "no-such-agent'; echo x".to_string()),
        ];
        let text = ask("/bin/sh", &script(&asked)).unwrap();
        let home = temp("shell");
        let got = read_answer(&text, &asked, &home, "/bin/sh").unwrap();
        assert_eq!(got.found, ["here"]);
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn one_installed_off_the_path_is_said_apart_from_one_missing() {
        let home = temp("off");
        std::fs::write(home.join(".local/bin/claude"), "").unwrap();
        let text = "welcome!\nobservatory-agent:PATH\n/usr/bin:/bin\n";
        assert_eq!(
            read_answer(text, &two(), &home, "/bin/zsh").unwrap(),
            AgentsInstalled {
                found: vec![],
                off_path: vec!["claude".into()],
                profile: Some("~/.zprofile".into()),
            }
        );
        let on = format!(
            "observatory-agent:claude\nobservatory-agent:PATH\n/bin:{}/.local/bin\n",
            home.display()
        );
        assert_eq!(
            read_answer(&on, &two(), &home, "/bin/zsh").unwrap(),
            AgentsInstalled {
                found: vec!["claude".into()],
                off_path: vec![],
                profile: None,
            }
        );
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn a_shell_that_stopped_early_says_nothing() {
        let home = temp("early");
        let half = "observatory-agent:codex\n";
        assert_eq!(read_answer(half, &two(), &home, "/bin/zsh"), None);
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn an_agent_pointed_at_another_program_is_looked_for_there() {
        let asked = programs(&json!({ "harnesses": { "claude": { "program": "my-claude" } } }));
        assert!(asked.contains(&("claude".into(), "my-claude".into())));
        assert!(asked.contains(&("codex".into(), "codex".into())));
    }
}
