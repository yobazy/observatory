//! ⌘↩ and Open in its app (S140): a file or folder opens in the app the Mac
//! opens it with only when it's somewhere threads work. That's inside a
//! checkout or worktree of a project the daemon knows (the webview passes
//! their folders, as it does for the guard's `scopes.json`), the system temp
//! folders where scratchpads live, or the app's own data folder (moments,
//! pastes). Symlinks are resolved first, so a link inside a project to a
//! file elsewhere counts as elsewhere. Programs and installers are refused
//! wherever they are, so a reply naming one can't get it run with a keypress.
//! This replaces the opener plugin's `allow-open-path` on `**`.

use std::path::{Path, PathBuf};

/// Programs and installers, by extension: never opened, wherever they are.
const PROGRAMS: &[&str] = &[
    "app", "command", "sh", "tool", "terminal", "pkg", "dmg", "workflow",
];

/// Why a path won't open.
#[derive(Debug, PartialEq, Eq)]
pub enum Refused {
    /// Not inside any of the places.
    Outside,
    /// A program or installer.
    Program,
    /// It isn't there, or can't be read.
    Gone(String),
}

impl Refused {
    /// What the app flashes for it, `name` being the file's name.
    pub fn message(&self, name: &str) -> String {
        match self {
            Refused::Outside => format!("Won't open {name}: it's outside your projects"),
            Refused::Program => format!("Won't open {name}: it's a program"),
            Refused::Gone(e) => format!("Couldn't open {name}: {e}"),
        }
    }
}

/// The folders files may be opened from, symlinks resolved.
pub struct Places(Vec<PathBuf>);

impl Places {
    /// Each of `dirs` that exists, resolved. A folder that is `home` or
    /// above it is dropped: a project there would let anything through.
    pub fn new(dirs: impl IntoIterator<Item = PathBuf>, home: Option<&Path>) -> Places {
        let home = home.and_then(|h| std::fs::canonicalize(h).ok());
        let mut out: Vec<PathBuf> = vec![];
        for dir in dirs {
            let Ok(dir) = std::fs::canonicalize(&dir) else {
                continue;
            };
            let wide = dir.parent().is_none() || home.as_ref().is_some_and(|h| h.starts_with(&dir));
            if !wide && !out.contains(&dir) {
                out.push(dir);
            }
        }
        Places(out)
    }
}

fn is_program(path: &Path, meta: &std::fs::Metadata) -> bool {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    if PROGRAMS.contains(&ext.as_str()) {
        return true;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.is_file() && meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        false
    }
}

/// The file or folder `path` names, symlinks resolved, when it may be
/// opened from `places`.
pub fn check(path: &Path, places: &Places) -> Result<PathBuf, Refused> {
    let real = std::fs::canonicalize(path).map_err(|e| Refused::Gone(e.to_string()))?;
    let meta = std::fs::metadata(&real).map_err(|e| Refused::Gone(e.to_string()))?;
    if is_program(&real, &meta) {
        return Err(Refused::Program);
    }
    if !places.0.iter().any(|p| real.starts_with(p)) {
        return Err(Refused::Outside);
    }
    Ok(real)
}

/// The places every open may use besides the projects: the temp folders
/// and the app's data folder.
fn own_places() -> Vec<PathBuf> {
    let mut out = crate::permissions::temp_dirs();
    out.push(std::env::temp_dir());
    out.extend(crate::app_dirs::data_dir().ok());
    out
}

/// Open `path` in the app the Mac opens it with, when `check` allows it.
/// `within` is every project's checkout and worktree folders.
#[tauri::command]
pub fn open_in_app(path: String, within: Vec<String>) -> Result<(), String> {
    let name = Path::new(&path)
        .file_name()
        .map_or_else(|| path.clone(), |n| n.to_string_lossy().into_owned());
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let dirs = within.into_iter().map(PathBuf::from).chain(own_places());
    let places = Places::new(dirs, home.as_deref());
    let real = check(Path::new(&path), &places).map_err(|r| r.message(&name))?;
    tauri_plugin_opener::open_path(&real, None::<&str>)
        .map_err(|e| format!("Couldn't open {name}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn scratch(name: &str) -> PathBuf {
        let d =
            std::env::temp_dir().join(format!("observatory-open-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        fs::canonicalize(&d).unwrap()
    }

    fn file(path: &Path, text: &str) -> PathBuf {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
        path.to_path_buf()
    }

    /// A home folder holding a project and its worktree folder, and a temp
    /// folder beside it, as the places the app would allow.
    struct Mac {
        root: PathBuf,
        home: PathBuf,
        project: PathBuf,
        worktree: PathBuf,
        temp: PathBuf,
    }

    impl Mac {
        fn new(name: &str) -> Mac {
            let root = scratch(name);
            let home = root.join("Users/you");
            let project = home.join("Programming/site");
            let worktree = home.join(".nebula/worktrees/site/fix-nav");
            let temp = root.join("private/tmp");
            for d in [&project, &worktree, &temp] {
                fs::create_dir_all(d).unwrap();
            }
            Mac {
                root,
                home,
                project,
                worktree,
                temp,
            }
        }

        fn places(&self) -> Places {
            let dirs = [&self.project, &self.worktree, &self.temp].map(|d| d.to_path_buf());
            Places::new(dirs, Some(&self.home))
        }
    }

    impl Drop for Mac {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn a_file_inside_a_project_opens() {
        let mac = Mac::new("project");
        let f = file(&mac.project.join("docs/plan.md"), "# Plan");
        assert_eq!(check(&f, &mac.places()), Ok(f));
    }

    #[test]
    fn a_file_inside_a_worktree_opens() {
        let mac = Mac::new("worktree");
        let f = file(&mac.worktree.join("mockup.html"), "<p>hi</p>");
        assert_eq!(check(&f, &mac.places()), Ok(f));
    }

    #[test]
    fn a_file_in_the_temp_folder_opens() {
        let mac = Mac::new("temp");
        let f = file(&mac.temp.join("claude-501/scratchpad/chart.png"), "png");
        assert_eq!(check(&f, &mac.places()), Ok(f));
    }

    #[test]
    fn a_folder_inside_the_places_opens() {
        let mac = Mac::new("folder");
        assert_eq!(
            check(&mac.worktree, &mac.places()),
            Ok(mac.worktree.clone())
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_out_of_a_project_is_refused() {
        let mac = Mac::new("symlink");
        let secret = file(&mac.home.join(".ssh/config"), "Host *");
        let link = mac.project.join("notes.txt");
        std::os::unix::fs::symlink(&secret, &link).unwrap();
        assert_eq!(check(&link, &mac.places()), Err(Refused::Outside));
    }

    #[test]
    fn a_file_in_the_home_folder_is_refused() {
        let mac = Mac::new("home");
        let f = file(&mac.home.join("Downloads/invoice.pdf"), "pdf");
        assert_eq!(check(&f, &mac.places()), Err(Refused::Outside));
    }

    #[test]
    fn a_command_file_inside_a_project_is_refused() {
        let mac = Mac::new("command");
        let f = file(&mac.project.join("setup.command"), "echo hi");
        assert_eq!(check(&f, &mac.places()), Err(Refused::Program));
    }

    #[test]
    fn an_app_bundle_inside_a_project_is_refused() {
        let mac = Mac::new("bundle");
        let app = mac.project.join("dist/Site.app");
        fs::create_dir_all(app.join("Contents")).unwrap();
        assert_eq!(check(&app, &mac.places()), Err(Refused::Program));
    }

    #[cfg(unix)]
    #[test]
    fn an_executable_script_is_refused() {
        use std::os::unix::fs::PermissionsExt;
        let mac = Mac::new("exec");
        let f = file(&mac.project.join("bin/deploy"), "#!/bin/sh\nrm -rf /");
        fs::set_permissions(&f, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(check(&f, &mac.places()), Err(Refused::Program));
    }

    #[test]
    fn a_path_that_climbs_out_of_a_project_is_refused() {
        let mac = Mac::new("climb");
        file(&mac.home.join("Downloads/invoice.pdf"), "pdf");
        let climb = mac.project.join("../../Downloads/invoice.pdf");
        assert_eq!(check(&climb, &mac.places()), Err(Refused::Outside));
    }

    #[test]
    fn a_project_at_the_home_folder_or_above_opens_nothing() {
        let mac = Mac::new("wide");
        let places = Places::new([mac.home.clone(), PathBuf::from("/")], Some(&mac.home));
        let f = file(&mac.home.join("Downloads/invoice.pdf"), "pdf");
        assert_eq!(check(&f, &places), Err(Refused::Outside));
    }

    #[test]
    fn a_missing_file_says_why() {
        let mac = Mac::new("missing");
        let r = check(&mac.project.join("gone.md"), &mac.places());
        assert!(matches!(r, Err(Refused::Gone(_))), "{r:?}");
    }

    #[test]
    fn the_refusals_read_as_the_app_flashes_them() {
        assert_eq!(
            Refused::Outside.message("config"),
            "Won't open config: it's outside your projects"
        );
        assert_eq!(
            Refused::Program.message("setup.command"),
            "Won't open setup.command: it's a program"
        );
    }

    #[test]
    fn the_capability_no_longer_lets_the_webview_open_any_path() {
        let caps = include_str!("../capabilities/default.json");
        assert!(!caps.contains("allow-open-path"), "{caps}");
    }
}
