//! A shell command split into its pipes, for a rule that has to be sure of
//! what it reads. Unlike `segments`, it keeps which commands feed which, and
//! it gives up (None) on anything it doesn't follow: `$(…)`, groups, loops,
//! functions, comments, heredocs, or a command that changes how the next ones
//! run.

/// Commands joined by `|`.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct Pipe {
    /// Each command's words, quotes taken off, with what it redirects to.
    pub commands: Vec<Vec<String>>,
    /// It reads or writes a file by redirection (`/dev/null` isn't one).
    pub redirects: bool,
}

/// What a command starts with when it's part of a loop, group or function,
/// or can change what a later command's name or words mean.
const UNSURE: &[&str] = &[
    "!",
    ".",
    "[[",
    "alias",
    "autoload",
    "bindkey",
    "builtin",
    "case",
    "command",
    "coproc",
    "declare",
    "do",
    "done",
    "elif",
    "else",
    "emulate",
    "enable",
    "esac",
    "eval",
    "exec",
    "export",
    "fc",
    "fi",
    "for",
    "foreach",
    "function",
    "hash",
    "history",
    "if",
    "integer",
    "local",
    "mapfile",
    "nocorrect",
    "noglob",
    "read",
    "readarray",
    "readonly",
    "repeat",
    "select",
    "set",
    "setopt",
    "shopt",
    "source",
    "then",
    "time",
    "trap",
    "typeset",
    "unalias",
    "unhash",
    "unset",
    "unsetopt",
    "until",
    "while",
    "zmodload",
    "{",
    "}",
];

fn sure(command: &[String]) -> bool {
    command
        .first()
        .is_none_or(|n| !UNSURE.contains(&n.as_str()) && !n.contains(['=', '$', '*', '?']))
}

#[derive(Default)]
struct Reader {
    pipes: Vec<Pipe>,
    pipe: Pipe,
    command: Vec<String>,
    word: Option<String>,
    /// The next word is what `>` writes.
    target: bool,
}

impl Reader {
    fn end_word(&mut self) {
        let Some(w) = self.word.take() else { return };
        if std::mem::take(&mut self.target) {
            if w == "/dev/null" {
                return;
            }
            self.pipe.redirects = true;
        }
        self.command.push(w);
    }

    /// Ends a command; false when it isn't one to be sure of.
    fn end_command(&mut self) -> bool {
        self.end_word();
        let c = std::mem::take(&mut self.command);
        let ok = !self.target && sure(&c);
        if !c.is_empty() {
            self.pipe.commands.push(c);
        }
        ok
    }

    fn end_pipe(&mut self) -> bool {
        let ok = self.end_command();
        let p = std::mem::take(&mut self.pipe);
        if !p.commands.is_empty() {
            self.pipes.push(p);
        }
        ok
    }

    fn push(&mut self, c: char) {
        self.word.get_or_insert_default().push(c);
    }
}

/// The pipes of `command`, in order, or None when it can't be followed.
pub(super) fn pipes(command: &str) -> Option<Vec<Pipe>> {
    // The last command's last word, under another name.
    if command.contains("$_") || command.contains("${_") {
        return None;
    }
    let mut r = Reader::default();
    let mut chars = command.chars().peekable();
    // A `|` with nothing after it yet: its command may be on the next line.
    let mut open = false;
    while let Some(c) = chars.next() {
        if !c.is_whitespace() {
            open = false;
        }
        match c {
            '\'' => {
                r.word.get_or_insert_default();
                loop {
                    match chars.next()? {
                        '\'' => break,
                        c => r.push(c),
                    }
                }
            }
            '"' => {
                r.word.get_or_insert_default();
                loop {
                    match chars.next()? {
                        '"' => break,
                        '`' => return None,
                        '$' if matches!(chars.peek(), Some('(' | '[')) => return None,
                        '\\' => match chars.next()? {
                            '\n' => {}
                            c @ ('"' | '\\' | '$' | '`') => r.push(c),
                            c => {
                                r.push('\\');
                                r.push(c);
                            }
                        },
                        c => r.push(c),
                    }
                }
            }
            '\\' => match chars.next()? {
                '\n' => {}
                c => r.push(c),
            },
            '`' | '(' | ')' | '<' => return None,
            '$' if matches!(chars.peek(), Some('\'' | '"' | '(' | '[')) => return None,
            '#' if r.word.is_none() => return None,
            '>' => {
                // `2>`: the number belongs to the redirection.
                if r.word
                    .as_ref()
                    .is_some_and(|w| w.chars().all(|c| c.is_ascii_digit()))
                {
                    r.word = None;
                }
                r.end_word();
                if r.target {
                    return None;
                }
                if chars.next_if_eq(&'&').is_some() {
                    // `2>&1` is no file; `>&x` is.
                    if chars.next_if(|c| matches!(c, '1' | '2')).is_none()
                        || chars
                            .peek()
                            .is_some_and(|c| !c.is_whitespace() && !matches!(c, ';' | '|' | '&'))
                    {
                        return None;
                    }
                } else {
                    chars.next_if(|c| matches!(c, '>' | '|'));
                    r.target = true;
                }
            }
            '&' if chars.peek() == Some(&'>') => r.end_word(),
            '|' if chars.next_if_eq(&'|').is_none() => {
                chars.next_if_eq(&'&');
                if !r.end_command() || r.pipe.commands.is_empty() {
                    return None;
                }
                open = true;
            }
            '\n' if open => {}
            '|' | '&' | ';' | '\n' => {
                if !r.end_pipe() {
                    return None;
                }
            }
            c if c.is_whitespace() => r.end_word(),
            c => r.push(c),
        }
    }
    (!open && r.end_pipe()).then_some(r.pipes)
}

#[cfg(test)]
mod tests {
    use super::pipes;

    fn split(command: &str) -> Vec<(Vec<String>, bool)> {
        pipes(command)
            .unwrap_or_else(|| panic!("{command}"))
            .into_iter()
            .map(|p| {
                let c = p.commands.iter().map(|c| c.join(" ")).collect();
                (c, p.redirects)
            })
            .collect()
    }

    #[test]
    fn a_command_splits_into_its_pipes() {
        let one = |c: &[&str], r| (c.iter().map(|s| s.to_string()).collect::<Vec<_>>(), r);
        assert_eq!(
            split("cat 'a b' 2>/dev/null | grep \"x|y\" 2>&1; ls &>/dev/null && echo hi > out"),
            [
                one(&["cat a b", "grep x|y"], false),
                one(&["ls"], false),
                one(&["echo hi out"], true)
            ]
        );
        assert_eq!(
            split("find a |\n  xargs rm\nls"),
            [one(&["find a", "xargs rm"], false), one(&["ls"], false)]
        );
        assert_eq!(split("a |& b || c & d").len(), 3);
    }

    #[test]
    fn what_it_cannot_follow_is_none() {
        for c in [
            "(find a) | xargs rm",
            "{ find a; } | xargs rm",
            "for f in a; do rm $f; done",
            "cat() { rm \"$@\"; }; cat a",
            "alias cat=rm\ncat a",
            "PATH=./bin; cat a",
            "cat a; rm $_",
            "cat a; rm \"${_}\"",
            "cat a # it's",
            "echo \"$(rm a)\"",
            "echo `rm a`",
            "cat <<E\na\nE",
            "cat < a",
            "exec > list; find a",
            "cat 'a",
            "cat a |",
            "cat a >",
            "cat a >& b",
        ] {
            assert_eq!(pipes(c), None, "{c}");
        }
    }
}
