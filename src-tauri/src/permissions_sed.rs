//! What a `sed` command does besides printing: a script can read and write
//! files (`r`, `w`, `s///w`) and, in GNU's, run commands (`e`, `s///e`), all
//! inside a word that looks like text. Both guards ask here
//! (permissions_shell.rs, scope_guard's shell_paths.rs).

/// What a sed command's scripts do.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Does {
    pub reads: Vec<String>,
    pub writes: Vec<String>,
    /// Commands it runs; an empty one is the text it's editing, run as one.
    pub runs: Vec<String>,
    /// A script that couldn't be read, or one in a file (`-f`).
    pub unread: bool,
    /// It edits its files in place.
    pub in_place: bool,
}

impl Does {
    /// Only prints what it's given, as far as can be told.
    pub fn only_prints(&self) -> bool {
        self.reads.is_empty()
            && self.writes.is_empty()
            && self.runs.is_empty()
            && !self.unread
            && !self.in_place
    }
}

/// What `sed` with `args` does.
pub(crate) fn does(args: &[&str]) -> Does {
    let mut out = Does::default();
    let (mut scripts, mut plain): (Vec<&str>, Vec<&str>) = (Vec::new(), Vec::new());
    let (mut given, mut bare_in_place, mut flags) = (false, false, true);
    let mut it = args.iter().copied().peekable();
    while let Some(a) = it.next() {
        if !flags || a == "-" || !a.starts_with('-') {
            plain.push(a);
        } else if a == "--" {
            flags = false;
        } else if let Some(long) = a.strip_prefix("--") {
            // GNU takes a long option's start for the whole of it.
            let (name, value) = long
                .split_once('=')
                .map_or((long, None), |(n, v)| (n, Some(v)));
            if name.starts_with('e') {
                given = true;
                scripts.extend(value.or_else(|| it.next()));
            } else if name.starts_with("fi") {
                given = true;
                out.unread = true;
                if value.is_none() {
                    it.next();
                }
            } else if name.starts_with('i') {
                out.in_place = true;
            } else if name.starts_with('l') && value.is_none() {
                it.next();
            }
        } else {
            for (i, c) in a.char_indices().skip(1) {
                let rest = &a[i + c.len_utf8()..];
                match c {
                    'e' => {
                        given = true;
                        scripts.extend(if rest.is_empty() {
                            it.next()
                        } else {
                            Some(rest)
                        });
                        break;
                    }
                    'f' => {
                        given = true;
                        out.unread = true;
                        if rest.is_empty() {
                            it.next();
                        }
                        break;
                    }
                    'i' | 'I' => {
                        out.in_place = true;
                        // BSD's suffix is a word of its own.
                        if rest.is_empty() {
                            let suffix = |n: &&str| n.is_empty() || n.starts_with('.');
                            bare_in_place = it.next_if(suffix).is_none();
                        }
                        break;
                    }
                    'l' => {
                        it.next_if(|n| n.chars().all(|c| c.is_ascii_digit()));
                    }
                    _ => {}
                }
            }
        }
    }
    if !given {
        scripts.extend(plain.first());
        // To BSD's sed, `-i x` takes x for the suffix, and the script is next.
        if let Some(files) = plain.get(1).filter(|_| bare_in_place).and_then(|s| read(s)) {
            out.writes.extend(files.writes);
            out.reads.extend(files.reads);
        }
    }
    match read(&scripts.join("\n")) {
        Some(d) => {
            out.reads.extend(d.reads);
            out.writes.extend(d.writes);
            out.runs.extend(d.runs);
        }
        None => out.unread = true,
    }
    out
}

/// A script both ways a `[…]` in a pattern is read: GNU's sed ends the
/// pattern at a delimiter inside one, BSD's doesn't. None when neither works.
fn read(script: &str) -> Option<Does> {
    let ways = [false, true].map(|brackets| {
        let mut r = Reader {
            chars: script.chars().collect(),
            at: 0,
            brackets,
            out: Does::default(),
        };
        r.script().map(|()| r.out)
    });
    let [a, b] = ways;
    match (a, b) {
        (Some(mut a), Some(b)) => {
            if a != b {
                a.reads.extend(b.reads);
                a.writes.extend(b.writes);
                a.runs.extend(b.runs);
            }
            Some(a)
        }
        (a, b) => a.or(b),
    }
}

struct Reader {
    chars: Vec<char>,
    at: usize,
    brackets: bool,
    out: Does,
}

impl Reader {
    fn peek(&self) -> Option<char> {
        self.chars.get(self.at).copied()
    }

    fn next(&mut self) -> Option<char> {
        let c = self.peek();
        self.at += usize::from(c.is_some());
        c
    }

    fn skip(&mut self, f: impl Fn(char) -> bool) {
        while self.peek().is_some_and(&f) {
            self.at += 1;
        }
    }

    /// What's left of the line, past the spaces.
    fn line(&mut self) -> String {
        self.skip(|c| c == ' ' || c == '\t');
        let from = self.at;
        self.skip(|c| c != '\n');
        self.chars[from..self.at].iter().collect()
    }

    /// Past the next `end` that isn't escaped (or, the BSD way, in a `[…]`).
    fn until(&mut self, end: char, pattern: bool) -> Option<()> {
        while let Some(c) = self.next() {
            if c == end {
                return Some(());
            }
            if c == '\\' {
                self.next()?;
            } else if c == '[' && pattern && self.brackets {
                self.at += usize::from(self.peek() == Some('^'));
                self.at += usize::from(self.peek() == Some(']'));
                while self.next()? != ']' {}
            }
        }
        None
    }

    fn address(&mut self) -> Option<()> {
        match self.peek() {
            Some('/') => {
                self.at += 1;
                self.until('/', true)?;
                self.skip(|c| c == 'I' || c == 'M');
            }
            Some('\\') => {
                self.at += 1;
                let end = self.next()?;
                self.until(end, true)?;
                self.skip(|c| c == 'I' || c == 'M');
            }
            _ => self.skip(|c| c.is_ascii_digit() || "$~+".contains(c)),
        }
        Some(())
    }

    fn script(&mut self) -> Option<()> {
        loop {
            self.skip(|c| c.is_whitespace() || c == ';');
            if self.peek().is_none() {
                return Some(());
            }
            self.address()?;
            self.skip(|c| c == ' ');
            if self.peek() == Some(',') {
                self.at += 1;
                self.skip(|c| c == ' ');
                self.address()?;
            }
            self.skip(|c| c == ' ' || c == '!' || c == '\t');
            match self.next()? {
                '{' => continue,
                '#' => {
                    self.line();
                }
                '}' | '=' | 'd' | 'D' | 'g' | 'G' | 'h' | 'H' | 'n' | 'N' | 'p' | 'P' | 'x'
                | 'z' | 'F' => self.ends()?,
                'l' | 'L' | 'q' | 'Q' => {
                    self.skip(|c| c == ' ');
                    self.skip(|c| c.is_ascii_digit());
                    self.ends()?;
                }
                ':' | 'b' | 't' | 'T' | 'v' => self.skip(|c| c != '\n' && c != ';' && c != '}'),
                'a' | 'i' | 'c' => {
                    // Text, to the first line that doesn't end in a backslash.
                    while let Some(c) = self.next() {
                        match c {
                            '\\' => {
                                self.next();
                            }
                            '\n' => break,
                            _ => {}
                        }
                    }
                }
                'r' | 'R' => {
                    let f = self.line();
                    self.out.reads.push(f);
                }
                'w' | 'W' => {
                    let f = self.line();
                    self.out.writes.push(f);
                }
                'e' => {
                    let c = self.line();
                    self.out.runs.push(c);
                }
                'y' => {
                    let end = self.next()?;
                    self.until(end, false)?;
                    self.until(end, false)?;
                    self.ends()?;
                }
                's' => {
                    let end = self.next()?;
                    self.until(end, true)?;
                    self.until(end, false)?;
                    self.flags()?;
                }
                _ => return None,
            }
        }
    }

    fn flags(&mut self) -> Option<()> {
        while let Some(c) = self.peek() {
            match c {
                'w' => {
                    self.at += 1;
                    let f = self.line();
                    self.out.writes.push(f);
                    return Some(());
                }
                'e' => self.out.runs.push(String::new()),
                'g' | 'p' | 'i' | 'I' | 'm' | 'M' | '0'..='9' => {}
                _ => break,
            }
            self.at += 1;
        }
        self.ends()
    }

    /// A command is over: a newline, `;`, `}`, a comment or the end.
    fn ends(&mut self) -> Option<()> {
        self.skip(|c| c == ' ' || c == '\t' || c == '\r');
        matches!(self.peek(), None | Some('\n' | ';' | '}' | '#')).then_some(())
    }
}

#[cfg(test)]
mod tests {
    use super::does;

    #[test]
    fn a_script_that_only_prints_or_edits_text_does_nothing_else() {
        for args in [
            &["-n", "1,20p", "f"][..],
            &["-n", "/deny/,$p"],
            &["-E", "s/(a|b)/w &/g;s,x,e,2"],
            &["s/[/]/_/g"],
            &["-ne", "/x/{s/a/b/;p;}", "-e", "$!d"],
            &["-n", "$="],
            &["1i\\\nwrite e", "f"],
            &["y/abc/wer/"],
            &["/^$/d; s/ *$//"],
            &[":a;N;$!ba;s/\n/ /g"],
        ] {
            assert!(does(args).only_prints(), "{args:?}: {:?}", does(args));
        }
    }

    #[test]
    fn files_and_commands_in_a_script_are_found() {
        let writes = |a: &[&str]| does(a).writes;
        assert_eq!(writes(&["-n", "w /x/y z"]), ["/x/y z"]);
        assert_eq!(writes(&["s/a/b/gw /x"]), ["/x"]);
        assert_eq!(writes(&["-ne", "p", "-e", "/q/W /x"]), ["/x"]);
        assert_eq!(writes(&["--expr=1,3!w /x"]), ["/x"]);
        assert_eq!(writes(&["-i", "x", "w /x"]), ["/x"]);
        assert_eq!(writes(&["-i", "", "w /x", "f"]), ["/x"]);
        assert_eq!(writes(&["s/[/]/b/w /x"]), ["/x"]);
        assert_eq!(does(&["$r /x", "f"]).reads, ["/x"]);
        assert_eq!(does(&["1e cat /x", "f"]).runs, ["cat /x"]);
        assert_eq!(does(&["s/a/b/e"]).runs, [""]);
        for unread in [
            &["-f", "x.sed", "f"][..],
            &["--file=x.sed"],
            &["s/a/b"],
            &["@"],
        ] {
            assert!(does(unread).unread, "{unread:?}");
        }
        for in_place in [
            &["-ni", "p"][..],
            &["-I", ".b", "p"],
            &["--in-place=.b", "p"],
        ] {
            assert!(does(in_place).in_place, "{in_place:?}");
        }
    }
}
