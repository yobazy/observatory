//! The web build's folder picker (src/web/folderPicker.ts): the folders in
//! one folder on this machine, since a browser can't pick from the hub's
//! disk, and the phone's Open folder (S68). Only the owner gets this far
//! (auth.rs).

use serde::Serialize;
use std::path::{Path, PathBuf};

/// Enough for any folder you'd browse by hand.
const MAX: usize = 500;

#[derive(Serialize, Debug, PartialEq)]
pub struct Listing {
    pub path: PathBuf,
    pub parent: Option<PathBuf>,
    /// Folder names, without hidden ones, sorted without regard to case.
    pub folders: Vec<String>,
    /// Whether it's a git checkout, as a project usually is.
    pub repo: bool,
    /// Which of `folders` are git checkouts, for the phone to mark.
    pub checkouts: Vec<String>,
}

/// The folders in `path`, or in the home folder when none is given.
pub fn list_folders(path: Option<PathBuf>) -> Result<Listing, String> {
    let path = match path.filter(|p| !p.as_os_str().is_empty()) {
        Some(p) => p,
        None => dirs::home_dir().ok_or("No home folder")?,
    };
    let path = std::fs::canonicalize(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut folders: Vec<String> = std::fs::read_dir(&path)
        .map_err(|e| format!("{}: {e}", path.display()))?
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| !n.starts_with('.'))
        .collect();
    folders.sort_by_key(|n| n.to_lowercase());
    folders.truncate(MAX);
    let checkouts = folders
        .iter()
        .filter(|n| path.join(n).join(".git").exists())
        .cloned()
        .collect();
    Ok(Listing {
        checkouts,
        parent: path.parent().map(Path::to_path_buf),
        repo: path.join(".git").exists(),
        folders,
        path,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders_are_listed_sorted_without_hidden_ones_or_files() {
        let dir = std::env::temp_dir().join(format!("obs-folders-{}", std::process::id()));
        for d in ["beta", "Alpha", ".hidden", "gamma/.git"] {
            std::fs::create_dir_all(dir.join(d)).unwrap();
        }
        std::fs::write(dir.join("notes.txt"), "x").unwrap();
        let got = list_folders(Some(dir.clone())).unwrap();
        assert_eq!(got.folders, ["Alpha", "beta", "gamma"]);
        assert!(!got.repo);
        assert_eq!(got.checkouts, ["gamma"]);
        assert!(list_folders(Some(dir.join("gamma"))).unwrap().repo);
        assert_eq!(
            got.parent,
            std::fs::canonicalize(&dir)
                .unwrap()
                .parent()
                .map(Path::to_path_buf)
        );
        assert!(list_folders(Some(dir.join("missing"))).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
