//! A previewed file as git last had it, for the phone's Before / After on a
//! changed picture (S81): its bytes at a revision (HEAD, or the base a
//! branch is compared with), and whether they're what's on disk now. Only for
//! a file opened for preview, as `/preview/…` serves only those, and only a
//! revision that's a plain name, so nothing reaches git as an option.

use crate::preview::PreviewScope;
use base64::Engine;
use serde::Serialize;
use std::path::Path;
use std::process::{Command, Stdio};

/// The most it sends: a picture bigger than this is left to the Mac.
pub const MAX_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Serialize, Debug)]
pub struct Before {
    /// The bytes git has, base64.
    data: String,
    size: u64,
    /// They're the same as the file on disk now: nothing to compare.
    same: bool,
}

/// `HEAD`, `main`, `origin/main`, `HEAD~1`, a commit id: never an option or
/// anything with spaces or a path's `:`.
fn plain_rev(rev: &str) -> bool {
    !rev.is_empty()
        && rev.len() <= 200
        && !rev.starts_with('-')
        && rev
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._/~^-".contains(c))
}

/// `git -C dir args…` with its raw stdout: a picture's bytes aren't text.
fn git_bytes(dir: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("couldn't run git: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(out.stdout)
}

pub fn file_before_capped(
    path: &str,
    rev: &str,
    scope: &PreviewScope,
    max: u64,
) -> Result<Before, String> {
    if !plain_rev(rev) {
        return Err(format!("{rev:?} isn't a revision"));
    }
    let path = Path::new(path);
    if !scope.allows(path) {
        return Err("not opened for preview".into());
    }
    let (Some(dir), Some(name)) = (path.parent(), path.file_name()) else {
        return Err("not a file".into());
    };
    // `rev:./name` is the file beside `dir`, wherever the repo's root is.
    let spec = format!("{rev}:./{}", name.to_string_lossy());
    let size: u64 = String::from_utf8_lossy(&git_bytes(dir, &["cat-file", "-s", &spec])?)
        .trim()
        .parse()
        .map_err(|_| format!("git has no {spec}"))?;
    if size > max {
        return Err(format!(
            "{} was {} MB at {rev}: too big to send",
            name.to_string_lossy(),
            size / (1024 * 1024)
        ));
    }
    let bytes = git_bytes(dir, &["cat-file", "blob", &spec])?;
    let same = std::fs::read(path).is_ok_and(|now| now == bytes);
    Ok(Before {
        data: base64::engine::general_purpose::STANDARD.encode(&bytes),
        size,
        same,
    })
}

/// `git_file_before {path, rev}`: the file at `rev` (HEAD when none).
pub async fn git_file_before(
    path: String,
    rev: Option<String>,
    scope: &'static PreviewScope,
) -> Result<Before, String> {
    let rev = rev.unwrap_or_else(|| "HEAD".into());
    tokio::task::spawn_blocking(move || file_before_capped(&path, &rev, scope, MAX_BYTES))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::preview::open_preview;
    use std::path::PathBuf;

    fn repo(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("obs-before-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("shots")).unwrap();
        let git = |args: &[&str]| {
            assert!(Command::new("git")
                .arg("-C")
                .arg(&dir)
                .args(args)
                .output()
                .unwrap()
                .status
                .success());
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["config", "user.email", "t@example.com"]);
        git(&["config", "user.name", "t"]);
        // A picture's bytes: NULs and bytes that aren't UTF-8.
        std::fs::write(
            dir.join("shots/home.png"),
            b"\x89PNG\r\n\x1a\n\x00\xff\xfe old",
        )
        .unwrap();
        std::fs::write(dir.join("notes.md"), "# notes\n").unwrap();
        git(&["add", "-A"]);
        git(&["commit", "-qm", "init"]);
        dir.canonicalize().unwrap()
    }

    fn opened(scope: &PreviewScope, path: &Path) -> String {
        open_preview(path.to_string_lossy().into_owned(), scope).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn decode(b: &Before) -> Vec<u8> {
        base64::engine::general_purpose::STANDARD
            .decode(&b.data)
            .unwrap()
    }

    #[test]
    fn a_changed_picture_comes_back_as_git_had_it_byte_for_byte() {
        let dir = repo("changed");
        let scope = PreviewScope::default();
        let png = dir.join("shots/home.png");
        std::fs::write(&png, b"\x89PNG\r\n\x1a\n\x00\xff new and bigger").unwrap();
        let got = file_before_capped(&opened(&scope, &png), "HEAD", &scope, MAX_BYTES).unwrap();
        assert_eq!(decode(&got), b"\x89PNG\r\n\x1a\n\x00\xff\xfe old");
        assert_eq!(got.size, 15);
        assert!(!got.same);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn an_unchanged_file_says_it_is_the_same() {
        let dir = repo("same");
        let scope = PreviewScope::default();
        let md = dir.join("notes.md");
        let got = file_before_capped(&opened(&scope, &md), "main", &scope, MAX_BYTES).unwrap();
        assert!(got.same);
        assert_eq!(decode(&got), b"# notes\n");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_new_file_one_not_opened_an_odd_rev_and_a_big_one_are_refused() {
        let dir = repo("refused");
        let scope = PreviewScope::default();
        let new = dir.join("shots/new.png");
        std::fs::write(&new, b"fresh").unwrap();
        assert!(file_before_capped(&opened(&scope, &new), "HEAD", &scope, MAX_BYTES).is_err());
        // Not opened for preview: refused before git is asked.
        let fresh = PreviewScope::default();
        let png = dir.join("shots/home.png").to_string_lossy().into_owned();
        assert_eq!(
            file_before_capped(&png, "HEAD", &fresh, MAX_BYTES).unwrap_err(),
            "not opened for preview"
        );
        let png = opened(&scope, &dir.join("shots/home.png"));
        for rev in ["-x", "--output=/tmp/x", "a b", "HEAD:secret", ""] {
            let err = file_before_capped(&png, rev, &scope, MAX_BYTES).unwrap_err();
            assert!(err.contains("isn't a revision"), "{rev}: {err}");
        }
        let err = file_before_capped(&png, "HEAD", &scope, 4).unwrap_err();
        assert!(err.contains("too big"), "{err}");
        let _ = std::fs::remove_dir_all(dir);
    }
}
