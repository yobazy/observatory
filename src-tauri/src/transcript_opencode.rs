//! The reader's side of an OpenCode conversation (`opencode_log.rs`): told
//! again from its start whenever it changed, with each entry keeping its
//! number, since what came before an entry doesn't move.

use super::Reading;
use crate::opencode_log::Source;
use std::io::{Error, ErrorKind};
use std::path::PathBuf;

impl Reading {
    /// The conversation of a thread of `kind`, kept in `log`, not read yet.
    pub(super) fn of(log: PathBuf, session: &str, kind: Option<&str>) -> Reading {
        Reading {
            log,
            codex: kind == Some("codex"),
            gemini: kind == Some("gemini"),
            opencode: (kind == Some("open_code")).then(|| Source::new(session)),
            ..Reading::default()
        }
    }

    /// Feed one raw log line to the Claude-format parser, translating Codex or
    /// Gemini lines first.
    pub(super) fn feed_line(&mut self, text: &str) {
        if self.codex {
            for l in crate::codex_log::as_claude(text) {
                self.read_line(&l);
            }
        } else if self.gemini {
            for l in crate::gemini_log::as_claude(text) {
                self.read_line(&l);
            }
        } else if text.contains("\"message\"")
            || text.contains("\"subtype\"")
            || text.contains("<task-notification>")
        {
            self.read_line(text);
        }
    }

    /// Read it again if it changed: NotFound when the database has nothing
    /// of it.
    pub(super) fn retell(&mut self, mut source: Source) -> std::io::Result<()> {
        let told = source.changed(&self.log).map_err(Error::other);
        if let Ok(Some(lines)) = &told {
            *self = Reading {
                log: std::mem::take(&mut self.log),
                ..Reading::default()
            };
            for l in lines {
                self.read_line(l);
            }
        }
        self.opencode = Some(source);
        told?;
        if self.entries.is_empty() {
            return Err(ErrorKind::NotFound.into());
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "transcript_opencode_tests.rs"]
mod tests;
