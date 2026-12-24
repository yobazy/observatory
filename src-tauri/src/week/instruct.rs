//! The files agents are instructed by, for the projects you picked: the
//! project's own CLAUDE.md, and yours for all of them. A change to one is
//! kept as what goes and what comes in its place, and made only once you
//! approve it, if the file is still as it was read. One in a project goes
//! through a task and a pull request there instead, so it's never changed
//! under a checkout's feet.

use super::answer::RawChange;
use super::store::{Around, Change, Chose, Kept};
use std::path::{Path, PathBuf};

/// Longer ones are left out: half a file can't be changed safely.
const LONGEST: usize = 40_000;
const PASSAGE: usize = 4_000;

pub struct File {
    pub id: String,
    pub path: PathBuf,
    pub text: String,
    pub project: Option<String>,
}

fn hash(text: &str) -> String {
    let digest = ring::digest::digest(&ring::digest::SHA256, text.as_bytes());
    digest.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

pub fn files(projects: &[String], home: Option<&Path>) -> Vec<File> {
    let theirs = projects
        .iter()
        .map(|p| (Path::new(p).join("CLAUDE.md"), Some(p.clone())));
    let yours = home.map(|h| (h.join(".claude/CLAUDE.md"), None));
    let mut out: Vec<File> = Vec::new();
    for (path, project) in theirs.chain(yours) {
        // A link out of the project isn't the project's to read.
        let inside = |p: &String| {
            Some(
                path.canonicalize()
                    .ok()?
                    .starts_with(Path::new(p).canonicalize().ok()?),
            )
        };
        if project.as_ref().is_some_and(|p| inside(p) != Some(true)) {
            continue;
        }
        let text = std::fs::read_to_string(&path).unwrap_or_default();
        if !text.trim().is_empty() && text.len() <= LONGEST {
            let id = format!("f{}", out.len() + 1);
            out.push(File {
                id,
                path,
                text,
                project,
            });
        }
    }
    out
}

/// Lines either side of a change that are kept to find it by.
const AROUND: usize = 2;

/// `text` with the change made, and what's then right before and after its
/// words; None when its passage isn't there once.
fn made(text: &str, old: &str, new: &str) -> Option<(String, Around)> {
    let (before, new, after) = if old.is_empty() {
        (text.trim_end(), format!("\n\n{}", new.trim()), "\n")
    } else {
        if text.matches(old).count() != 1 {
            return None;
        }
        let (before, after) = text.split_once(old)?;
        (before, new.to_string(), after)
    };
    let from = before.rmatch_indices('\n').nth(AROUND);
    let to = after.match_indices('\n').nth(AROUND);
    let around = Around {
        before: before[from.map_or(0, |(i, _)| i + 1)..].into(),
        after: after[..to.map_or(after.len(), |(i, _)| i + 1)].into(),
    };
    Some((format!("{before}{new}{after}"), around))
}

/// `text` with the change put back; None unless it's there once as it was
/// made, the lines around it too.
fn unmade(text: &str, c: &Change) -> Option<String> {
    let Around { before, after } = c.around.as_ref()?;
    let new = match c.old.is_empty() {
        true => format!("\n\n{}", c.new.trim()),
        false => c.new.clone(),
    };
    let is = format!("{before}{new}{after}");
    // Two that overlap count as two.
    let starts = text.char_indices().map(|(i, _)| i);
    let mut at = starts.filter(|i| text[*i..].starts_with(&is));
    let (i, more) = (at.next()?, at.next());
    let edges = (!before.is_empty() || i == 0) && (!after.is_empty() || i + is.len() == text.len());
    (more.is_none() && edges).then(|| {
        let rest = &text[i + is.len()..];
        format!("{}{before}{}{after}{rest}", &text[..i], c.old)
    })
}

/// A character the diff wouldn't show: it could say more than what you approve.
fn unseen(c: char) -> bool {
    (c.is_control() && c != '\n' && c != '\t')
        || matches!(c, '\u{ad}' | '\u{61c}' | '\u{180e}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}'
            | '\u{2060}'..='\u{206f}' | '\u{feff}' | '\u{fff9}'..='\u{fffb}' | '\u{e0000}'..='\u{e0fff}')
}

/// The change as it may be shown; None when it can't be made.
pub fn check(raw: &RawChange, files: &[File]) -> Option<Change> {
    let f = files.iter().find(|f| f.id == raw.file.trim())?;
    let long = raw.old.len().max(raw.new.len()) > PASSAGE;
    let nothing = raw.old == raw.new || (raw.old.is_empty() && raw.new.trim().is_empty());
    if long || nothing || raw.new.chars().any(unseen) {
        return None;
    }
    made(&f.text, &raw.old, &raw.new)?;
    Some(Change {
        file: f.path.to_string_lossy().into_owned(),
        old: raw.old.clone(),
        new: raw.new.clone(),
        hash: hash(&f.text),
        project: f.project.clone(),
        applied: None,
        reverted: None,
        around: None,
    })
}

/// Make suggestion `id`'s change, and count it as picked.
pub fn apply(kept: &mut Kept, id: &str, now: i64) -> Result<(), String> {
    let s = kept.suggestion(id)?;
    let c = s.change.as_mut().ok_or("It changes no file.")?;
    if c.applied.is_some() {
        return Err("That change is made already.".into());
    }
    if c.project.is_some() {
        return Err("A project's file is changed by a task in it.".into());
    }
    let (path, text) = read(c)?;
    if hash(&text) != c.hash {
        return Err("The file changed since, so it was left as it is.".into());
    }
    let (new, around) =
        made(&text, &c.old, &c.new).ok_or("The passage isn't in the file any more.")?;
    write(&path, &new)?;
    (c.applied, c.around) = (Some(now), Some(around));
    (s.chose, s.chose_at) = (Some(Chose::Picked), Some(now));
    s.shipped = Some(now);
    Ok(())
}

/// Put suggestion `id`'s change back, where it's still as it was made.
pub fn revert(kept: &mut Kept, id: &str, now: i64) -> Result<(), String> {
    let s = kept.suggestion(id)?;
    let c = s.change.as_mut().ok_or("It changes no file.")?;
    if c.applied.is_none() || c.reverted.is_some() {
        return Err("That change isn't in the file.".into());
    }
    let (path, text) = read(c)?;
    let new = unmade(&text, c);
    let new = new.ok_or("Those lines changed since, so put it back by hand.")?;
    write(&path, &new)?;
    c.reverted = Some(now);
    Ok(())
}

/// The file itself, through a link, and what's in it.
fn read(c: &Change) -> Result<(PathBuf, String), String> {
    let path = Path::new(&c.file).canonicalize();
    let path = path.map_err(|e| format!("Couldn't read {}: {e}", c.file))?;
    let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    Ok((path, text))
}

fn write(path: &Path, new: &str) -> Result<(), String> {
    let tmp = path.with_extension("md.observatory-tmp");
    let write = std::fs::write(&tmp, new)
        .and_then(|()| std::fs::metadata(path))
        .and_then(|m| std::fs::set_permissions(&tmp, m.permissions()))
        .and_then(|()| std::fs::rename(&tmp, path));
    if let Err(e) = write {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("Couldn't write {}: {e}", path.display()));
    }
    Ok(())
}
