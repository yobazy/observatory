//! What a thread's CLI starts with. nebula starts every thread through the
//! user's own shell, interactive and login, so their startup files can give
//! `claude` another provider, or be what `claude` means. The suggestions
//! (suggest.rs) are asked with the same environment, or not at all.

use crate::router;
use std::collections::HashMap;
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Starting a shell with a lot in its startup files can take a while.
const TIMEOUT: Duration = Duration::from_secs(15);
/// When the shell is asked again.
const AGAIN: Duration = Duration::from_secs(600);
/// After a CLI's name: what it is once its alias is out of the way.
const UNDER: &str = "-under";
const MARK: &str = "__observatory_suggest__";

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Shell {
    pub env: HashMap<String, String>,
    /// What the shell says each CLI is: a path, an alias or a function. And
    /// the same under its alias (`UNDER`).
    pub means: HashMap<String, String>,
    /// Variables whose value goes on over a line, which isn't read.
    pub long: Vec<String>,
    /// What the app has and the shell doesn't.
    pub unset: Vec<String>,
}

/// The user's shell as a thread gets it, kept for a while, so not every reply
/// waits on it. That goes for one that couldn't be asked too.
pub(crate) fn threads_shell() -> Result<Shell, String> {
    type Asked = (Instant, Result<Shell, String>);
    static KEPT: Mutex<Option<Asked>> = Mutex::new(None);
    let mut kept = KEPT.lock().unwrap_or_else(|e| e.into_inner());
    match &*kept {
        Some((at, shell)) if at.elapsed() < AGAIN => return shell.clone(),
        _ => {}
    }
    // As nebula picks it.
    let shell = ask(
        &std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into()),
        |_| {},
    );
    *kept = Some((Instant::now(), shell.clone()));
    shell
}

/// `also` is a last word on the command, for the tests.
pub(crate) fn ask(program: &str, also: impl FnOnce(&mut Command)) -> Result<Shell, String> {
    // Others, fish among them, don't tell a function from a program this way.
    let name = program.rsplit('/').next().unwrap_or_default();
    if !["bash", "zsh", "sh", "dash"].contains(&name) {
        return Err(format!("What {name} gives a thread can't be told"));
    }
    let clis = ["claude", "codex", "opencode"]
        .map(|c| {
            // An alias hides a function of the same name, which it then runs.
            let under = format!("(unalias {c} 2>/dev/null; command -v {c})");
            format!("echo {MARK}{c}; command -v {c}; echo {MARK}{c}{UNDER}; {under}; ")
        })
        .concat();
    let script = format!("{clis}echo {MARK}env; /usr/bin/env; echo {MARK}end");
    let words = [program, "-l", "-i", "-c", &script].map(str::to_string);
    let path = std::env::var("PATH").unwrap_or_default();
    let dir = router::neutral_dir();
    let out = router::run_apart(&words, String::new(), &dir, &path, TIMEOUT, |c| {
        crate::suggest::no_thread(c);
        also(c);
    })?;
    let mut shell = read(&out).ok_or("The shell's environment can't be read")?;
    shell.unset = std::env::vars_os()
        .map(|(name, _)| name.to_string_lossy().into_owned())
        .filter(|name| !shell.env.contains_key(name) && !shell.long.contains(name))
        .collect();
    Ok(shell)
}

/// The answer to `ask`'s script, whatever the startup files print around it.
fn read(out: &str) -> Option<Shell> {
    let mut shell = Shell::default();
    let mut part = "";
    let mut last: Option<String> = None;
    for line in out.lines() {
        if let Some((_, name)) = line.split_once(MARK) {
            part = name;
        } else if part == "env" {
            let var = line.split_once('=').filter(|(name, _)| {
                !name.is_empty()
                    && name
                        .chars()
                        .all(|c| "_%".contains(c) || c.is_ascii_alphanumeric())
            });
            match var {
                // A function bash exports, `BASH_FUNC_name%%`: the lines
                // after are its body, and nothing before it is unfinished.
                Some((name, _)) if name.contains('%') => last = None,
                Some((name, value)) => {
                    shell.env.insert(name.into(), value.into());
                    last = Some(name.into());
                }
                // The value before went on over a line: left as the app has it.
                None => {
                    if let Some(name) = last.take() {
                        shell.env.remove(&name);
                        shell.long.push(name);
                    }
                }
            }
        } else if !part.is_empty() && !line.trim().is_empty() {
            shell.means.insert(part.into(), line.trim().into());
        }
    }
    (part == "end").then_some(shell)
}

/// What an alias may add and still be the same agent on the same provider.
const HARMLESS: [&str; 5] = [
    "--dangerously-skip-permissions",
    "--allow-dangerously-skip-permissions",
    "--dangerously-bypass-approvals-and-sandbox",
    "--yolo",
    "--verbose",
];

impl Shell {
    /// The program `cli` is in a thread, when nebula starts it as `set`. Err
    /// when that isn't plainly the CLI itself: a function, or an alias for a
    /// wrapper or with other settings can take a thread to another provider,
    /// and the run wouldn't follow.
    pub(crate) fn runs(&self, cli: &str, set: &str) -> Result<String, String> {
        let own = || format!("{cli} isn't here, or is the shell's own");
        let means = |name: &str| self.means.get(name).cloned().unwrap_or_default();
        // One the run can't be given may name a provider.
        let agents = ["ANTHROPIC_", "CLAUDE_", "OPENAI_", "CODEX_", "OPENCODE_"];
        if self
            .long
            .iter()
            .any(|v| agents.iter().any(|a| v.starts_with(a)))
        {
            return Err(format!("A variable of {cli}'s can't be read"));
        }
        let what = if set == cli { means(cli) } else { set.into() };
        let what = what.strip_prefix("alias ").unwrap_or(&what);
        let words = match what.strip_prefix(&format!("{cli}=")) {
            Some(alias) => router::split_command(&router::split_command(alias)?.join(" "))?,
            None => vec![what.to_string()],
        };
        let (first, rest) = words.split_first().ok_or_else(own)?;
        let program = match (first.strip_prefix("~/"), self.env.get("HOME")) {
            (Some(rest), Some(home)) => format!("{home}/{rest}"),
            _ if first == cli => means(&format!("{cli}{UNDER}")),
            _ => first.clone(),
        };
        let itself = program.starts_with('/') && program.ends_with(&format!("/{cli}"));
        if itself && rest.iter().all(|w| HARMLESS.contains(&w.as_str())) {
            Ok(program)
        } else {
            Err(own())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_threads_environment_comes_from_the_shells_startup_files() {
        let home = std::env::temp_dir().join(format!("obs-suggest-shell-{}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        let rc =
            "echo hello; unset CARGO_PKG_NAME; export ANTHROPIC_BASE_URL=https://proxy.example\n\
            export KEY='a\n b'\nclaude() { :; }\nalias codex='codex --profile work'\n";
        std::fs::write(home.join(".bashrc"), rc).unwrap();
        std::fs::write(home.join(".bash_profile"), ". ~/.bashrc\n").unwrap();
        let shell = ask("/bin/bash", |c| {
            c.env("HOME", &home);
        });
        let _ = std::fs::remove_dir_all(&home);
        let shell = shell.unwrap();
        assert_eq!(shell.env["ANTHROPIC_BASE_URL"], "https://proxy.example");
        assert_eq!(shell.env.get("KEY"), None);
        assert_eq!(shell.long, ["KEY"]);
        assert!(shell.unset.iter().any(|name| name == "CARGO_PKG_NAME"));
        assert!(shell.runs("claude", "claude").is_err());
        assert!(shell.runs("codex", "codex").is_err());
    }

    #[test]
    fn only_the_cli_itself_is_asked() {
        let runs = |what: &str| {
            let means = [("claude", what), ("claude-under", "/bin/claude")];
            let means = means.map(|(k, v)| (k.into(), v.into())).into();
            let env = HashMap::from([("HOME".into(), "/Users/me".into())]);
            Shell {
                env,
                means,
                ..Shell::default()
            }
            .runs("claude", "claude")
            .ok()
        };
        for (what, program) in [
            ("/usr/local/bin/claude", "/usr/local/bin/claude"),
            (
                "alias claude=/Users/me/.claude/local/claude",
                "/Users/me/.claude/local/claude",
            ),
            (
                "alias claude='claude --dangerously-skip-permissions'",
                "/bin/claude",
            ),
        ] {
            assert_eq!(runs(what).as_deref(), Some(program));
        }
        for what in [
            "",
            "claude-work",
            "alias claude=claude-work",
            "alias claude='/opt/work/claude-work'",
            "alias claude='CLAUDE_CODE_USE_BEDROCK=1 claude'",
            "alias claude='env X=1 claude'",
            "alias claude='claude --settings work.json'",
            "alias claude='claude; true'",
        ] {
            assert_eq!(runs(what), None, "{what}");
        }
        assert!(Shell::default().runs("claude", "claude").is_err());
        // What nebula's settings start instead of it.
        let means = ["claude", "claude-under"].map(|k| (k.into(), "/bin/claude".into()));
        let shell = Shell {
            means: means.into(),
            ..Shell::default()
        };
        let set = |program: &str| shell.runs("claude", program).ok();
        assert_eq!(set("claude").as_deref(), Some("/bin/claude"));
        assert_eq!(set("/opt/claude").as_deref(), Some("/opt/claude"));
        assert_eq!(set("claude-work"), None);
        assert_eq!(set("/opt/claude-work"), None);
    }

    /// What bash gives a thread with `rc` as its startup file.
    fn with(name: &str, shell: &str, rc: &str) -> Result<Shell, String> {
        let home = std::env::temp_dir().join(format!("obs-suggest-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join(".bash_profile"), rc).unwrap();
        let program = home.join(shell);
        std::os::unix::fs::symlink("/bin/bash", &program).unwrap();
        let said = ask(program.to_str().unwrap(), |c| {
            c.env("HOME", &home);
        });
        let _ = std::fs::remove_dir_all(&home);
        said
    }

    #[test]
    fn a_function_under_an_alias_is_found() {
        let flag = "alias codex='codex --yolo'\n";
        let bin = "codex() { :; }\n";
        assert!(with("both", "bash", &format!("{bin}{flag}"))
            .unwrap()
            .runs("codex", "codex")
            .is_err());
        let path = "mkdir -p ~/bin; echo '#!/bin/sh' > ~/bin/codex; chmod +x ~/bin/codex\n\
            PATH=$HOME/bin:$PATH\n";
        let plain = with("alias", "bash", &format!("{path}{flag}")).unwrap();
        assert!(plain
            .runs("codex", "codex")
            .unwrap()
            .ends_with("/bin/codex"));
    }

    #[test]
    fn a_provider_variable_that_cant_be_read_means_no_run() {
        let rc = "codex() { :; }; export CODEX_HEADERS='a\n b'\n";
        let shell = with("long", "bash", rc).unwrap();
        assert!(shell.runs("codex", "/bin/codex").is_err());
        let shell = with("short", "bash", "export KEY='a\n b'\n").unwrap();
        assert!(shell.runs("codex", "/bin/codex").is_ok());
    }

    #[test]
    fn a_shell_whose_functions_cant_be_told_isnt_asked() {
        assert!(with("known", "bash", "").is_ok());
        assert!(with("unknown", "fish", "").is_err());
    }

    #[test]
    fn a_job_left_running_by_a_startup_file_isnt_waited_for() {
        let started = Instant::now();
        // The second is in a session of its own, out of the kill's reach.
        let rc =
            "sleep 8 &\nperl -MPOSIX -e 'fork && exit; POSIX::setsid(); sleep 8'\nexport A=b\n";
        assert_eq!(with("job", "bash", rc).unwrap().env["A"], "b");
        assert!(started.elapsed() < Duration::from_secs(6));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_shell_has_a_session_and_so_no_terminal() {
        let rc = "export SID=$(ps -o sid= -p $$ | tr -d ' ') MINE=$$\n";
        let env = with("session", "bash", rc).unwrap().env;
        assert_eq!(env["SID"], env["MINE"]);
    }

    #[test]
    fn a_function_bash_exports_takes_no_variable_with_it() {
        let out = format!(
            "{MARK}env\nPATH=/bin\nBASH_FUNC_nvm%%=() {{  local a=1;\n echo $a\n}}\nCERT=one\ntwo\nHOME=/h\n{MARK}end\n"
        );
        let env = read(&out).unwrap().env;
        let kept = [("PATH", "/bin"), ("HOME", "/h")];
        assert_eq!(env, kept.map(|(k, v)| (k.into(), v.into())).into());
    }

    #[test]
    fn an_answer_cut_short_is_no_answer() {
        assert_eq!(read(&format!("{MARK}env\nA=b\n")), None);
        assert_eq!(read("hello\n"), None);
    }
}
