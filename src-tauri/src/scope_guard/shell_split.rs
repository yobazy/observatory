//! Splitting a shell command into words, the near way (`words`) and the way
//! the shell does (`segments`), for the guard and Run free's hook.

/// A command's words, near enough: split on spaces and shell operators,
/// quotes dropped.
pub(crate) fn words(command: &str) -> Vec<String> {
    command
        .split(|c: char| {
            c.is_whitespace() || matches!(c, ';' | '|' | '&' | '(' | ')' | '<' | '>' | '`')
        })
        .map(|w| w.trim_matches(|c| c == '"' || c == '\''))
        .filter(|w| !w.is_empty())
        .map(String::from)
        .collect()
}

/// The subcommand in a program's arguments: the first word that isn't a
/// flag, skipping `-C <dir>` and `-c <key=value>` as git takes them.
pub(crate) fn subcommand(args: &[String]) -> Option<&str> {
    let mut i = 0;
    while let Some(a) = args.get(i) {
        if a == "-C" || a == "-c" {
            i += 2;
        } else if a.starts_with('-') {
            i += 1;
        } else {
            return Some(a);
        }
    }
    None
}

/// A command line as the shell splits it: one list of words per simple
/// command (`a && b; c | d` is four), quotes kept together and taken off.
pub(crate) fn segments(command: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut seg: Vec<String> = Vec::new();
    let mut word = String::new();
    let mut in_word = false;
    let mut chars = command.chars().peekable();
    let mut quote: Option<char> = None;
    while let Some(c) = chars.next() {
        match quote {
            Some('\'') if c == '\'' => quote = None,
            Some('"') if c == '"' => quote = None,
            Some('"') if c == '\\' => {
                if let Some(n) = chars.next() {
                    word.push(n);
                }
            }
            Some(_) => word.push(c),
            None => match c {
                '\'' | '"' => {
                    quote = Some(c);
                    in_word = true;
                }
                '\\' => {
                    if let Some(n) = chars.next() {
                        word.push(n);
                        in_word = true;
                    }
                }
                ';' | '|' | '&' | '(' | ')' | '\n' | '`' => {
                    if in_word {
                        seg.push(std::mem::take(&mut word));
                        in_word = false;
                    }
                    if !seg.is_empty() {
                        out.push(std::mem::take(&mut seg));
                    }
                }
                c if c.is_whitespace() => {
                    if in_word {
                        seg.push(std::mem::take(&mut word));
                        in_word = false;
                    }
                }
                c => {
                    word.push(c);
                    in_word = true;
                }
            },
        }
    }
    if in_word {
        seg.push(word);
    }
    if !seg.is_empty() {
        out.push(seg);
    }
    out
}
