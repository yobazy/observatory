//! What the Read view's reply box offers as you type: the files of a
//! thread's checkout for `@`, and the project's skills for `/`.

use serde::Serialize;
use std::path::{Path, PathBuf};

use crate::git::git;

/// Files listed at most, so a huge repo doesn't stall the picker.
const MAX_FILES: usize = 20_000;

/// A checkout's root, if `root` is one: an absolute folder that exists.
fn checkout(root: &str) -> Result<PathBuf, String> {
    let path = Path::new(root);
    if !path.is_absolute() || !path.is_dir() {
        return Err(format!("{root} isn't a folder"));
    }
    Ok(path.to_path_buf())
}

/// The files git knows in `root`, tracked and untracked but not ignored,
/// relative to it.
#[tauri::command]
pub async fn reader_files(root: String) -> Result<Vec<String>, String> {
    let dir = checkout(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        // -z: names as they are, not C-quoted ("caf\303\251.md").
        let out = git(
            &dir,
            &[
                "ls-files",
                "-z",
                "--cached",
                "--others",
                "--exclude-standard",
            ],
        )?;
        let mut files: Vec<String> = out
            .split('\0')
            .filter(|f| !f.is_empty())
            .map(str::to_string)
            .collect();
        files.dedup();
        files.truncate(MAX_FILES);
        Ok(files)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Skill {
    name: String,
    description: String,
}

/// A SKILL.md's name and description, from its front matter; the folder's
/// name when it gives none.
fn skill_of(folder: &str, text: &str) -> Skill {
    let mut name = folder.to_string();
    let mut description = String::new();
    let mut lines = text.lines();
    if lines.next().map(str::trim) == Some("---") {
        for line in lines.by_ref() {
            if line.trim() == "---" {
                break;
            }
            let Some((key, value)) = line.split_once(':') else {
                continue;
            };
            let value = value.trim().trim_matches(|c| c == '"' || c == '\'');
            match key.trim() {
                "name" if !value.is_empty() => name = value.to_string(),
                "description" => description = value.to_string(),
                _ => {}
            }
        }
    }
    Skill { name, description }
}

/// The skills in `root`'s `.claude/skills`, by name.
fn skills_in(root: &Path) -> Vec<Skill> {
    let Ok(dirs) = std::fs::read_dir(root.join(".claude/skills")) else {
        return vec![];
    };
    let mut skills: Vec<Skill> = dirs
        .flatten()
        .filter_map(|d| {
            let folder = d.file_name().to_string_lossy().to_string();
            let text = std::fs::read_to_string(d.path().join("SKILL.md")).ok()?;
            Some(skill_of(&folder, &text))
        })
        .collect();
    skills.sort_by(|a, b| a.name.cmp(&b.name));
    skills
}

#[tauri::command]
pub async fn reader_skills(root: String) -> Result<Vec<Skill>, String> {
    let dir = checkout(&root)?;
    tauri::async_runtime::spawn_blocking(move || Ok(skills_in(&dir)))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_skill_reads_its_name_and_description() {
        let text =
            "---\nname: ship\ndescription: \"Commit and push: the short way\"\n---\n# Ship\n";
        assert_eq!(
            skill_of("folder", text),
            Skill {
                name: "ship".into(),
                description: "Commit and push: the short way".into()
            }
        );
        assert_eq!(skill_of("tidy", "# No front matter").name, "tidy");
        assert_eq!(
            skill_of("tidy", "---\ndescription: x\n---").name,
            "tidy",
            "no name, the folder's"
        );
    }

    #[test]
    fn a_projects_skills_are_listed_by_name() {
        let root = std::env::temp_dir().join(format!("reader-skills-{}", std::process::id()));
        for (folder, name) in [("b", "beta"), ("a", "alpha")] {
            let dir = root.join(".claude/skills").join(folder);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(
                dir.join("SKILL.md"),
                format!("---\nname: {name}\ndescription: does {name}\n---\n"),
            )
            .unwrap();
        }
        std::fs::create_dir_all(root.join(".claude/skills/empty")).unwrap();
        let names: Vec<_> = skills_in(&root).into_iter().map(|s| s.name).collect();
        std::fs::remove_dir_all(&root).unwrap();
        assert_eq!(names, ["alpha", "beta"]);
        assert!(skills_in(Path::new("/nowhere/at/all")).is_empty());
    }

    #[test]
    fn only_a_folder_is_a_checkout() {
        assert!(checkout("relative/path").is_err());
        assert!(checkout("/nowhere/at/all").is_err());
        assert!(checkout(env!("CARGO_MANIFEST_DIR")).is_ok());
    }
}
