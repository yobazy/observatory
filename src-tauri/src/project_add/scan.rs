//! Import repositories (S88): a folder picked that isn't a repo but holds
//! some ("~/Programming", a client's folder) lists them to add at once.
//! Breadth first, three levels down, at most `CAP`; build output, package
//! folders and hidden ones are skipped, and a repo's own folders aren't
//! looked in (its submodules and vendored copies aren't projects).

use serde::Serialize;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};

const DEPTH: usize = 3;
pub const CAP: usize = 100;
const SKIP: &[&str] = &["node_modules", "dist", "build", ".next", "vendor", "target"];

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RepoScan {
    pub root: PathBuf,
    /// Shallowest first, then by name.
    pub repos: Vec<PathBuf>,
    /// More were there than `CAP`.
    pub capped: bool,
}

fn is_repo(dir: &Path) -> bool {
    dir.join(".git").exists()
}

/// The repositories under `root` (not `root` itself).
pub fn scan_repos(root: &Path) -> Result<RepoScan, String> {
    let root = std::fs::canonicalize(root).map_err(|e| format!("{}: {e}", root.display()))?;
    let mut repos = Vec::new();
    let mut queue = VecDeque::from([(root.clone(), 0usize)]);
    while let Some((dir, depth)) = queue.pop_front() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        let mut children: Vec<(String, PathBuf)> = entries
            .flatten()
            // A link to a folder isn't followed: it could loop, or lead off the disk.
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .filter_map(|e| Some((e.file_name().into_string().ok()?, e.path())))
            .filter(|(n, _)| !n.starts_with('.') && !SKIP.contains(&n.as_str()))
            .collect();
        children.sort_by_key(|(n, _)| n.to_lowercase());
        for (_, path) in children {
            if is_repo(&path) {
                if repos.len() == CAP {
                    return Ok(RepoScan {
                        root,
                        repos,
                        capped: true,
                    });
                }
                repos.push(path);
            } else if depth + 1 < DEPTH {
                queue.push_back((path, depth + 1));
            }
        }
    }
    Ok(RepoScan {
        root,
        repos,
        capped: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("obs-add-scan-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::canonicalize(dir).unwrap()
    }

    fn repo(at: &Path) {
        std::fs::create_dir_all(at.join(".git")).unwrap();
    }

    #[test]
    fn repos_down_to_three_levels_are_found_and_the_rest_skipped() {
        let root = temp("depth");
        repo(&root.join("one"));
        repo(&root.join("clients/two"));
        repo(&root.join("clients/acme/three"));
        repo(&root.join("clients/acme/deep/four"));
        repo(&root.join("web/node_modules/pkg"));
        repo(&root.join("app/target/x"));
        repo(&root.join(".cache/hidden"));
        // A repo inside a repo is the outer one's business.
        repo(&root.join("one/packages/inner"));
        std::fs::write(root.join("notes.txt"), "x").unwrap();
        let got = scan_repos(&root).unwrap();
        assert_eq!(
            got.repos,
            [
                root.join("one"),
                root.join("clients/two"),
                root.join("clients/acme/three")
            ]
        );
        assert!(!got.capped);
        assert_eq!(got.root, root);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_scan_stops_at_its_cap() {
        let root = temp("cap");
        for i in 0..CAP + 5 {
            repo(&root.join(format!("r{i:03}")));
        }
        let got = scan_repos(&root).unwrap();
        assert_eq!(got.repos.len(), CAP);
        assert!(got.capped);
        assert_eq!(got.repos[0], root.join("r000"));
        std::fs::remove_dir_all(root).unwrap();
    }
}
