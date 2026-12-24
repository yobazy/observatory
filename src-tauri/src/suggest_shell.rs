//! What a thread's CLI starts with. nebula starts every thread through the
//! user's own shell, interactive and login, so their startup files can give
//! `claude` another provider, or be what `claude` means. The suggestions
//! (suggest.rs) are asked with the same environment, or not at all.

use crate::router;
use std::collections::HashMap;
use std::process::Command;
use std::sync::Mutex;
use std::time::Duration;

/// Starting a shell with a lot in its startup files can take a while.
const TIMEOUT: Duration = Duration::from_secs(15);
const MARK: &str = "__observatory_suggest__";

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Shell {
    pub env: HashMap<String, String>,
    /// What the shell says each CLI is: a path, an alias or a function.
    pub means: HashMap<String, String>,
}

/// The user's shell as a thread gets it, asked once and then kept.
pub(crate) fn threads_shell() -> Result<Shell, String> {
    static KEPT: Mutex<Option<Shell>> = Mutex::new(None);
    let mut kept = KEPT.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(shell) = &*kept {
        return Ok(shell.clone());
    }
    let program = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let shell = ask(&program, |_| {})?;
    *kept = Some(shell.clone());
    Ok(shell)
}

/// `also` is a last word on the command, for the tests.
pub(crate) fn ask(program: &str, also: impl FnOnce(&mut Command)) -> Result<Shell, String> {
    let clis = ["claude", "codex", "opencode"]
        .map(|c| format!("echo {MARK}{c}; command -v {c}; "))
        .concat();
    let script = format!("{clis}echo {MARK}env; /usr/bin/env; echo {MARK}end");
    let words = [program, "-l", "-i", "-c", &script].map(str::to_string);
    let path = std::env::var("PATH").unwrap_or_default();
    let dir = router::neutral_dir();
    let out = router::run_with(&words, String::new(), &dir, &path, TIMEOUT, |c| {
        super::suggest::apart(c);
        also(c);
    })?;
    read(&out).ok_or_else(|| "The shell's environment can't be read".into())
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
            let var = line
                .split_once('=')
                .filter(|(name, _)| !name.is_empty() && !name.contains(char::is_whitespace));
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
                    last.take().map(|name| shell.env.remove(&name));
                }
            }
        } else if !part.is_empty() && !line.trim().is_empty() {
            shell.means.insert(part.into(), line.trim().into());
        }
    }
    (part == "end").then_some(shell)
}

impl Shell {
    /// Err when `cli` is something in a thread that the run wouldn't be: a
    /// function, or an alias that sets a variable or picks other settings.
    pub(crate) fn plain(&self, cli: &str) -> Result<(), String> {
        let what = self.means.get(cli).map(String::as_str).unwrap_or(cli);
        let alias = what.strip_prefix("alias ").unwrap_or(what);
        let plain = match alias.split_once('=') {
            Some((_, means)) => {
                let means = format!(" {} ", means.trim_matches(['\'', '"']));
                let other = ["=", "settings", "profile", " -c ", " -p ", " --oss "];
                !other.iter().any(|o| means.contains(o))
            }
            None => what.starts_with('/'),
        };
        if plain {
            Ok(())
        } else {
            Err(format!("{cli} isn't here, or is the shell's own"))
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
        let rc = "echo hello; export ANTHROPIC_BASE_URL=https://proxy.example\n\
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
        assert!(shell.plain("claude").is_err());
        assert!(shell.plain("codex").is_err());
    }

    #[test]
    fn an_alias_that_only_adds_a_flag_or_a_path_is_still_the_cli() {
        let is = |what: &str| {
            let means = HashMap::from([("claude".to_string(), what.to_string())]);
            let env = HashMap::new();
            Shell { env, means }.plain("claude").is_ok()
        };
        assert!(is("/usr/local/bin/claude"));
        assert!(is("alias claude='/Users/me/.claude/local/claude'"));
        assert!(is("alias claude='claude --dangerously-skip-permissions'"));
        assert!(!is("claude"));
        assert!(!is("alias claude='CLAUDE_CODE_USE_BEDROCK=1 claude'"));
        assert!(!is("alias claude='claude --settings work.json'"));
        assert!(!Shell::default().plain("claude").is_ok());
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
