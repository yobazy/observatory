//! Splitting a shell command line into simple commands for Run free
//! (permissions_shell.rs), near enough to how bash and zsh read it: quotes
//! (`'…'`, `"…"`, `$'…'` with its escapes), backslashes, `#` comments,
//! operators (`; & && || | |& ( )` and newlines), redirections with their
//! targets, heredoc bodies (data, apart from the commands an unquoted one
//! runs in `$(…)`), and the commands inside `$(…)` and backticks.

/// One word, its quotes taken off. `var` when it holds a `$` the shell
/// expands; `glob` when it holds an unquoted `*`, `?`, `[` or a brace list.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct Word {
    pub text: String,
    pub var: bool,
    pub glob: bool,
}

/// A redirection: its target, and whether it writes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Redirect {
    pub write: bool,
    pub target: Word,
}

/// One simple command.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct Cmd {
    pub words: Vec<Word>,
    pub redirects: Vec<Redirect>,
    /// Text handed to it on stdin by a heredoc (`<<`) or here-string (`<<<`).
    pub input: Option<String>,
    /// Its stdin is the previous command's output (`|`).
    pub piped: bool,
    /// The commands inside `$(…)` and backticks in its words, and in an
    /// unquoted heredoc's body: they run too.
    pub subs: Vec<String>,
}

#[derive(Clone, Copy, PartialEq)]
enum Pending {
    None,
    Redirect(bool),
    Heredoc { strip: bool },
    HereString,
}

struct Lexer {
    chars: Vec<char>,
    at: usize,
    cmds: Vec<Cmd>,
    cmd: Cmd,
    word: Word,
    in_word: bool,
    brace: bool,
    pending: Pending,
    /// Heredocs waiting for the next newline: their command's index once
    /// it's ended, delimiter, quoted, strip tabs.
    heredocs: Vec<(usize, String, bool, bool)>,
    next_piped: bool,
    /// Where the `((…))` it's in ends: `<<` there is a shift.
    arithmetic: usize,
}

/// `src` as simple commands, in order.
pub(super) fn lex(src: &str) -> Vec<Cmd> {
    let mut l = Lexer {
        chars: src.chars().collect(),
        at: 0,
        cmds: Vec::new(),
        cmd: Cmd::default(),
        word: Word::default(),
        in_word: false,
        brace: false,
        pending: Pending::None,
        heredocs: Vec::new(),
        next_piped: false,
        arithmetic: 0,
    };
    l.run();
    l.cmds
}

impl Lexer {
    fn peek(&self, n: usize) -> Option<char> {
        self.chars.get(self.at + n).copied()
    }

    fn run(&mut self) {
        while let Some(c) = self.peek(0) {
            self.join_dollar();
            match c {
                '#' if !self.in_word => {
                    while self.peek(0).is_some_and(|c| c != '\n') {
                        self.at += 1;
                    }
                    continue;
                }
                '\\' => {
                    match self.peek(1) {
                        Some('\n') => {}
                        Some(n) => {
                            self.word.text.push(n);
                            self.in_word = true;
                        }
                        None => {}
                    }
                    self.at += 2;
                    continue;
                }
                '\'' => {
                    self.at += 1;
                    while let Some(c) = self.peek(0) {
                        self.at += 1;
                        if c == '\'' {
                            break;
                        }
                        self.word.text.push(c);
                    }
                    self.in_word = true;
                    continue;
                }
                '$' if self.peek(1) == Some('\'') => {
                    self.at += 2;
                    self.ansi_c();
                    self.in_word = true;
                    continue;
                }
                '"' => {
                    self.at += 1;
                    self.double_quoted();
                    self.in_word = true;
                    continue;
                }
                '$' if self.peek(1) == Some('(') => {
                    self.substitution();
                    continue;
                }
                '`' => {
                    self.backtick();
                    continue;
                }
                '$' => {
                    self.word.var = true;
                    self.word.text.push('$');
                    self.in_word = true;
                }
                '*' | '?' | '[' => {
                    self.word.glob = true;
                    self.word.text.push(c);
                    self.in_word = true;
                }
                '{' => {
                    self.brace = self.in_word || self.peek(1).is_some_and(|n| !n.is_whitespace());
                    self.word.text.push(c);
                    self.in_word = true;
                }
                '\n' => {
                    self.end_word();
                    self.end_cmd(false);
                    self.at += 1;
                    self.heredoc_bodies();
                    continue;
                }
                // Any other space (a carriage return) is part of a word.
                ' ' | '\t' => self.end_word(),
                '<' | '>' => {
                    self.redirect();
                    continue;
                }
                '&' if self.peek(1) == Some('>') => {
                    self.end_word();
                    self.at += if self.peek(2) == Some('>') { 3 } else { 2 };
                    if matches!(self.peek(0), Some('!' | '|')) {
                        self.at += 1; // zsh's `&>!`
                    }
                    self.pending = Pending::Redirect(true);
                    continue;
                }
                '|' => {
                    self.end_word();
                    let or = self.peek(1) == Some('|');
                    self.end_cmd(!or);
                    self.at += if or || self.peek(1) == Some('&') {
                        2
                    } else {
                        1
                    };
                    continue;
                }
                ';' | '&' | '(' | ')' => {
                    if c == '(' && self.peek(1) == Some('(') {
                        let rest = &self.chars[self.at..];
                        let end = rest.windows(2).position(|w| w == [')', ')']);
                        self.arithmetic = self.at + end.unwrap_or(0);
                    }
                    self.end_word();
                    self.end_cmd(false);
                }
                c => {
                    self.word.text.push(c);
                    self.in_word = true;
                }
            }
            self.at += 1;
        }
        self.end_word();
        self.end_cmd(false);
        self.heredoc_bodies();
    }

    /// A `$` whose name or `(` is on the next line, past a continuation.
    fn join_dollar(&mut self) {
        while self.chars[self.at..].starts_with(&['$', '\\', '\n']) {
            self.chars.drain(self.at + 1..self.at + 3);
        }
    }

    /// `$'…'`: backslash escapes as bash reads them.
    fn ansi_c(&mut self) {
        while let Some(c) = self.peek(0) {
            self.at += 1;
            match c {
                '\'' => return,
                '\\' => {
                    let Some(e) = self.peek(0) else { return };
                    self.at += 1;
                    let ch = match e {
                        'n' => '\n',
                        't' => '\t',
                        'r' => '\r',
                        'a' => '\x07',
                        'e' | 'E' => '\x1b',
                        'x' => {
                            let hex: String = self.chars[self.at..]
                                .iter()
                                .take(2)
                                .take_while(|c| c.is_ascii_hexdigit())
                                .collect();
                            self.at += hex.len();
                            u32::from_str_radix(&hex, 16)
                                .ok()
                                .and_then(char::from_u32)
                                .unwrap_or('\0')
                        }
                        '0'..='7' => {
                            let mut oct = e.to_string();
                            while oct.len() < 3
                                && self.peek(0).is_some_and(|c| ('0'..='7').contains(&c))
                            {
                                oct.push(self.chars[self.at]);
                                self.at += 1;
                            }
                            u32::from_str_radix(&oct, 8)
                                .ok()
                                .and_then(char::from_u32)
                                .unwrap_or('\0')
                        }
                        'u' | 'U' => {
                            let most = if e == 'u' { 4 } else { 8 };
                            let hex: String = self.chars[self.at..]
                                .iter()
                                .take(most)
                                .take_while(|c| c.is_ascii_hexdigit())
                                .collect();
                            self.at += hex.len();
                            u32::from_str_radix(&hex, 16)
                                .ok()
                                .and_then(char::from_u32)
                                .unwrap_or('\0')
                        }
                        other => other,
                    };
                    self.word.text.push(ch);
                }
                c => self.word.text.push(c),
            }
        }
    }

    fn double_quoted(&mut self) {
        while let Some(c) = self.peek(0) {
            self.join_dollar();
            match c {
                '"' => {
                    self.at += 1;
                    return;
                }
                '\\' if self
                    .peek(1)
                    .is_some_and(|n| matches!(n, '$' | '`' | '"' | '\\' | '\n')) =>
                {
                    if self.peek(1) != Some('\n') {
                        self.word.text.push(self.chars[self.at + 1]);
                    }
                    self.at += 2;
                }
                '$' if self.peek(1) == Some('(') => self.substitution(),
                '`' => self.backtick(),
                '$' => {
                    self.word.var = true;
                    self.word.text.push('$');
                    self.at += 1;
                }
                c => {
                    self.word.text.push(c);
                    self.at += 1;
                }
            }
        }
    }

    /// `$(…)` (or `$((…))`, arithmetic, which runs nothing) at `at`.
    fn substitution(&mut self) {
        let arithmetic = self.peek(2) == Some('(');
        let start = self.at + 2;
        let mut depth = 0;
        let mut quote: Option<char> = None;
        let mut i = self.at + 1;
        while i < self.chars.len() {
            let c = self.chars[i];
            match quote {
                Some(q) if c == q => quote = None,
                Some('"') if c == '\\' => i += 1,
                Some(_) => {}
                None => match c {
                    '\'' | '"' => quote = Some(c),
                    '\\' => i += 1,
                    '(' => depth += 1,
                    ')' => {
                        depth -= 1;
                        if depth == 0 {
                            break;
                        }
                    }
                    _ => {}
                },
            }
            i += 1;
        }
        let inner: String = self.chars[start..i.min(self.chars.len())].iter().collect();
        if !arithmetic {
            self.cmd.subs.push(inner.clone());
        } else if inner.contains("$(") || inner.contains('`') {
            // Arithmetic runs only the commands inside it.
            self.cmd
                .subs
                .push(format!(": \"{}\"", inner.replace('"', " ")));
        }
        self.word.text.push_str(&format!("$({inner})"));
        self.word.var = true;
        self.in_word = true;
        self.at = (i + 1).min(self.chars.len());
    }

    fn backtick(&mut self) {
        let start = self.at + 1;
        let mut i = start;
        while i < self.chars.len() && self.chars[i] != '`' {
            if self.chars[i] == '\\' {
                i += 1;
            }
            i += 1;
        }
        let inner: String = self.chars[start..i.min(self.chars.len())].iter().collect();
        self.cmd.subs.push(inner.clone());
        self.word.text.push_str(&format!("$({inner})"));
        self.word.var = true;
        self.in_word = true;
        self.at = (i + 1).min(self.chars.len());
    }

    fn redirect(&mut self) {
        // A number just before it is the file descriptor, not a word.
        if self.in_word
            && !self.word.text.is_empty()
            && self.word.text.chars().all(|c| c.is_ascii_digit())
        {
            self.word = Word::default();
            self.in_word = false;
        }
        self.end_word();
        // An operator can be split by a line continuation.
        for n in 1..3 {
            while (self.peek(n), self.peek(n + 1)) == (Some('\\'), Some('\n')) {
                self.chars.drain(self.at + n..self.at + n + 2);
            }
        }
        let c = self.chars[self.at];
        let rest: String = self.chars[self.at..].iter().take(3).collect();
        let (len, pending) = if rest.starts_with("<<") && self.at < self.arithmetic {
            self.at += 2;
            return;
        } else if rest == ">>&" {
            let zsh = matches!(self.peek(3), Some('!' | '|'));
            (3 + usize::from(zsh), Pending::Redirect(true))
        } else if [">>!", ">&!", ">&|"].iter().any(|o| rest.starts_with(o)) {
            (3, Pending::Redirect(true)) // zsh's, as `>>|` is
        } else if rest.starts_with(">!") {
            (2, Pending::Redirect(true))
        } else if rest.starts_with("<<<") {
            (3, Pending::HereString)
        } else if rest.starts_with("<<-") {
            (3, Pending::Heredoc { strip: true })
        } else if rest.starts_with("<<") {
            (2, Pending::Heredoc { strip: false })
        } else if rest.starts_with(">>") || rest.starts_with(">|") || rest.starts_with("<>") {
            (2, Pending::Redirect(true))
        } else if rest.starts_with(">&") || rest.starts_with("<&") {
            // To another descriptor (`2>&1`), or a file after it (`>& f`).
            let target_is_fd = self.peek(2).is_some_and(|n| n.is_ascii_digit() || n == '-');
            if target_is_fd {
                self.at += 2;
                while self.peek(0).is_some_and(|n| n.is_ascii_digit() || n == '-') {
                    self.at += 1;
                }
                return;
            }
            (2, Pending::Redirect(c == '>'))
        } else {
            (1, Pending::Redirect(c == '>'))
        };
        self.at += len;
        self.pending = pending;
    }

    fn end_word(&mut self) {
        if !self.in_word {
            return;
        }
        let mut word = std::mem::take(&mut self.word);
        if self.brace
            && (word.text.contains(',') || word.text.contains(".."))
            && word.text.contains('}')
        {
            word.glob = true;
        }
        self.in_word = false;
        self.brace = false;
        match std::mem::replace(&mut self.pending, Pending::None) {
            Pending::None => self.cmd.words.push(word),
            Pending::Redirect(write) => self.cmd.redirects.push(Redirect {
                write,
                target: word,
            }),
            Pending::HereString => self.cmd.input = Some(word.text),
            Pending::Heredoc { strip } => {
                let quoted = self.raw_had_quotes();
                self.heredocs
                    .push((self.cmds.len(), word.text, quoted, strip));
            }
        }
    }

    /// Whether the word just read (a heredoc's delimiter) was quoted, which
    /// makes its body plain text.
    fn raw_had_quotes(&self) -> bool {
        // Past the end when the line stops at a backslash.
        let end = self.at.min(self.chars.len());
        let mut i = end;
        while i > 0 && !self.chars[i - 1].is_whitespace() && self.chars[i - 1] != '<' {
            i -= 1;
        }
        self.chars[i.min(end)..end]
            .iter()
            .any(|c| matches!(c, '\'' | '"' | '\\'))
    }

    fn end_cmd(&mut self, pipe: bool) {
        let cmd = std::mem::take(&mut self.cmd);
        let empty = cmd.words.is_empty()
            && cmd.redirects.is_empty()
            && cmd.subs.is_empty()
            && cmd.input.is_none();
        let waiting = self.heredocs.iter().any(|(at, ..)| *at == self.cmds.len());
        if !empty || waiting {
            let mut cmd = cmd;
            cmd.piped = self.next_piped;
            self.cmds.push(cmd);
            self.next_piped = pipe;
        } else if pipe {
            self.next_piped = true;
        }
    }

    /// After a newline: the bodies of the heredocs started on that line.
    fn heredoc_bodies(&mut self) {
        for (at, delim, quoted, strip) in std::mem::take(&mut self.heredocs) {
            let mut body = String::new();
            while self.at < self.chars.len() {
                let end = self.chars[self.at..]
                    .iter()
                    .position(|&c| c == '\n')
                    .map_or(self.chars.len(), |p| self.at + p);
                let line: String = self.chars[self.at..end].iter().collect();
                self.at = (end + 1).min(self.chars.len().max(end));
                let line = if strip {
                    line.trim_start_matches('\t').to_string()
                } else {
                    line
                };
                if line == delim {
                    break;
                }
                body.push_str(&line);
                body.push('\n');
            }
            if let Some(cmd) = self.cmds.get_mut(at) {
                if !quoted {
                    let inner = lex(&format!("x {}", body.replace('\n', " ")));
                    cmd.subs.extend(inner.into_iter().flat_map(|c| c.subs));
                }
                cmd.input = Some(body);
            }
        }
    }
}
