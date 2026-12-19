//! What a thread may read of Observatory's own in `~/Library`, to debug the
//! app: the logs, settings, moments and pastes scope_guard's `folders.rs`
//! names. Keys lie beside them, so nothing else there is read, and since
//! some of it runs code or sets Claude's rules, none of it is changed. The
//! file tools read what's named. A shell command may name it only to a
//! program that just reads, in a line where nothing is left to guess: text
//! worked out as it runs, or handed to another program, could lead to a key.
//! Both the limits and the scope guard read commands this way.

use super::lex::{lex, Word};
use super::sed;
use super::{Call, Check};
use std::path::{Path, PathBuf};

/// Programs that only read the files they're named, whatever their flags
/// but for the ones `reads_only` knows. None prints or makes up a path.
const READERS: &[&str] = &[
    "cat", "head", "tail", "grep", "egrep", "fgrep", "rg", "ls", "sed", "wc", "jq", "stat", "du",
    "diff", "cmp", "cut", "shasum", "md5", "test", "[", "find", "cp", "file",
];
/// Words that change what later ones mean, or run text: none belongs in a
/// line that reads these files.
const CHANGES: &[&str] = &[
    "eval",
    "alias",
    "source",
    ".",
    "trap",
    "shopt",
    "set",
    "setopt",
    "unsetopt",
    "emulate",
    "exec",
    "enable",
    "export",
    "declare",
    "typeset",
    "local",
    "readonly",
    "read",
    "mapfile",
    "readarray",
    "unset",
    "hash",
    "for",
    "while",
    "until",
    "if",
    "case",
    "select",
    "function",
    "coproc",
    "!",
    "time",
    "command",
    "builtin",
    "noglob",
    "nocorrect",
    "-",
    "env",
    "nohup",
    "do",
    "done",
    "then",
    "else",
    "elif",
    "fi",
    "esac",
];
/// Programs that take text from a pipe and neither open nor run what's in it.
const FILTERS: &[&str] = &["uniq", "tr", "column", "nl", "fold", "paste", "rev"];
/// Wrappers that only run the program after them.
const WRAPPERS: &[&str] = &["timeout", "nice"];

/// Whether `program` is the machine's own: a plain name, or one in its
/// folders. `./cat` is whatever a project put there.
pub(super) fn installed(program: &str) -> bool {
    let dir = program.rsplit_once('/').map(|(d, _)| d);
    dir.is_none_or(|d| ["/bin", "/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"].contains(&d))
}

/// Whether `name` with `args` only reads what it names.
pub(super) fn reads_only(name: &str, args: &[String]) -> bool {
    READERS.contains(&name)
        && match name {
            "sed" => {
                let args: Vec<&str> = args.iter().map(String::as_str).collect();
                sed::does(&args).only_prints()
            }
            // A preprocessor is a program it runs on each file.
            "rg" => !args
                .iter()
                .any(|a| a.starts_with("--pre") || a.starts_with("--hostname-bin")),
            "find" => !args.iter().any(|a| {
                ["-delete", "-exec", "-ok", "-fprint", "-fls", "-files0"]
                    .iter()
                    .any(|f| a.starts_with(f))
            }),
            // Not `-l` or `-s`: a link would open the file to a later write.
            "cp" => args.iter().filter(|a| a.starts_with('-')).all(|a| {
                a[1..].chars().all(|c| "RrapPvnf".contains(c))
                    || matches!(a.as_str(), "--recursive" | "--archive" | "--verbose")
            }),
            // `import` and `-f` read other files, wherever they say.
            "jq" => !args.iter().any(|a| {
                let flag = a.starts_with('-') && !a.starts_with("--");
                imports(a) || a.starts_with("--from-file") || (flag && a.contains(['f', 'L']))
            }),
            "file" => (args.iter().filter(|a| a.starts_with('-')))
                .all(|a| a[1..].chars().all(|c| "bLhiI".contains(c)) || a == "--mime-type"),
            _ => true,
        }
}

/// Whether a jq program takes in a module.
pub(super) fn imports(program: &str) -> bool {
    ["import", "include"].iter().any(|w| {
        program.match_indices(w).any(|(i, _)| {
            let name = |c: char| c.is_alphanumeric() || c == '_';
            let before = program[..i].chars().next_back();
            let after = program[i + w.len()..].chars().next();
            !before.is_some_and(|c| name(c) || ".$\"".contains(c)) && !after.is_some_and(name)
        })
    })
}

/// `scripts/drive replay <moment>` (or through `scripts/pc`), which a
/// moment's prompt tells its thread to run (src/nebula/moments.ts).
pub(super) fn replays(roots: &[PathBuf], program: &str, args: &[String]) -> bool {
    let ours = |script: &str| {
        let program = program.strip_prefix("./").unwrap_or(program);
        program == script || roots.iter().any(|r| Path::new(program) == r.join(script))
    };
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args.as_slice() {
        ["replay", _] => ours("scripts/drive"),
        ["drive", "replay", _] => ours("scripts/pc"),
        _ => false,
    }
}

/// `sort` with nothing that names a file or a program: neither `-o`, `-T`,
/// `--files0-from` nor `--compress-program`.
fn sorts(args: &[String]) -> bool {
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let Some(flags) = a.strip_prefix('-') else {
            return false;
        };
        if flags == "k" || flags == "t" {
            it.next();
        } else if !flags.starts_with(['k', 't'])
            && !flags.chars().all(|c| "nrufhVgbdiMs".contains(c))
        {
            return false;
        }
    }
    true
}

/// What keeps a line that reads these files from being plain, if anything:
/// what each word says is then what the shell hands over, whichever shell
/// it is. So no variables but `$HOME` and `$PWD`, substitutions, brace
/// lists, parentheses, heredocs, assignments or words of `CHANGES`.
pub(super) fn not_plain(src: &str) -> Option<String> {
    let chars: Vec<char> = src.chars().collect();
    if src.contains("\\\n") {
        return Some("it goes on over a line's end".into());
    }
    let odd = |c: &char| (c.is_whitespace() || c.is_control()) && !" \t\n".contains(*c);
    if chars.iter().any(odd) {
        return Some("it has a character that only looks like a space".into());
    }
    let (mut at, mut quoted, mut fresh) = (0, false, true);
    // Where the word being read began, past its opening quote.
    let mut start = 0;
    while at < chars.len() {
        let c = chars[at];
        let next = chars.get(at + 1).copied().unwrap_or(' ');
        let word_start = fresh;
        fresh = !quoted && (c.is_whitespace() || ";|&".contains(c));
        if !quoted && (fresh || "<>".contains(c) || (c == '"' && at == start)) {
            start = at + 1;
        }
        match c {
            '\\' => at += 1,
            '"' => quoted = !quoted,
            '`' => return Some("it runs a command inside another".into()),
            '$' => {
                let rest: String = chars[at..].iter().take(8).collect();
                let name = ["${HOME}", "${PWD}", "$HOME", "$PWD", "$?"]
                    .into_iter()
                    .find(|n| rest.starts_with(n));
                let end = name.map(|n| at + n.chars().count());
                let whole = |e: &usize| {
                    let after = chars.get(*e).copied().unwrap_or(' ');
                    chars[e - 1] == '}'
                        || !(after.is_alphanumeric()
                            || after == '_'
                            || after == '['
                            || after == ':')
                };
                if let Some(end) = end.filter(whole).filter(|e| {
                    let after = chars.get(*e).copied().unwrap_or(' ');
                    // zsh reads `$?[9]` and `$?:h` as more than a number.
                    at == start || (next == '?' && chars[at - 1] == ' ' && " \";\n".contains(after))
                }) {
                    at = end;
                    continue;
                }
                // A regex's end of line.
                if !(quoted && matches!(next, '"' | ' ' | '|')) {
                    return Some("it uses a variable or a substitution".into());
                }
            }
            _ if quoted => {}
            '\'' => {
                at += 1;
                while chars.get(at).is_some_and(|c| *c != '\'') {
                    at += 1;
                }
            }
            '#' if word_start => {
                while chars.get(at + 1).is_some_and(|c| *c != '\n') {
                    at += 1;
                }
            }
            '{' | '}' | '(' | ')' => return Some(format!("it has a `{c}` outside quotes")),
            '<' if next == '<' => return Some("it has a heredoc".into()),
            '>' | '&' if next == '!' => return Some("it writes with `>!`".into()),
            _ => {}
        }
        at += 1;
    }
    for cmd in lex(src) {
        if let Some(w) = cmd
            .words
            .iter()
            .find(|w| sets(w))
            .filter(|_| sets(&cmd.words[0]))
        {
            return Some(format!("it sets `{}`", w.text));
        }
        let first = cmd.words.first().map_or("", |w| w.text.as_str());
        let names = first == "printf" && cmd.words.iter().any(|w| w.text.starts_with("-v"));
        if CHANGES.contains(&first) || names {
            return Some(format!("it uses `{first}`"));
        }
    }
    None
}

/// `X=1` before a command, but for telling a script where the app's socket is.
fn sets(w: &Word) -> bool {
    let name = w.text.split(['=', '+', '[']).next().unwrap_or_default();
    name.len() < w.text.len()
        && w.text.contains('=')
        && !name.is_empty()
        && !name.starts_with(|c: char| c.is_ascii_digit())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        && !is_socket(w)
}

/// `OBSERVATORY_CONTROL=…/live-control.sock`: a script's to use, and no file.
pub(super) fn is_socket(w: &Word) -> bool {
    w.text.starts_with("OBSERVATORY_CONTROL=")
        && w.text.ends_with("/live-control.sock")
        && !w.text.contains("dev.bazil")
}

/// Whether `name` may take the output of a command that names these files.
pub(super) fn filters(name: &str, args: &[String]) -> bool {
    let json_tool = name == "python3" && args == ["-m", "json.tool"];
    json_tool
        || (name == "sort" && sorts(args))
        || FILTERS.contains(&name)
        || (name != "cp" && name != "find" && reads_only(name, args))
}

pub(super) fn plain_wrapper(name: &str) -> bool {
    WRAPPERS.contains(&name)
}

pub(super) fn app_no(p: &Path) -> Call {
    Call::Deny(only_read(p))
}

pub(super) fn only_read(p: &Path) -> String {
    format!(
        "{} is Observatory's own, which threads read but never change.",
        p.display()
    )
}

/// Why a command that names Observatory's files is refused: it isn't one
/// that only reads.
pub(super) fn not_a_reader(name: &str, p: &Path) -> String {
    format!(
        "`{name}` names {}, which is Observatory's own: only plain reading commands (cat, grep, \
         tail, ls, sed -n, jq, cp out of it) may name it.",
        p.display()
    )
}

/// Why a line that reads them is refused for something else in it.
pub(super) fn left_to_guess(what: &str) -> String {
    format!(
        "This line reads Observatory's own files in ~/Library, and {what}, which could lead to \
         its keys there. Run the read on its own, with its path written out, and pipe it only to \
         programs like grep, jq, cut, sort or head."
    )
}

/// Why `command`, a task thread's, is refused for what it does in
/// `~/Library`; None when it stays out or only reads what it may.
pub(crate) fn library_refusal(
    roots: &[PathBuf],
    home: &Path,
    cwd: &Path,
    command: &str,
) -> Option<String> {
    let check = Check {
        only_library: true,
        ..Check::new(roots.to_vec(), home, cwd)
    };
    match check.shell(command) {
        Call::Deny(why) => Some(why),
        _ => None,
    }
}

#[cfg(test)]
#[path = "permissions_app_tests.rs"]
mod tests;
