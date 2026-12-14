use super::*;
use std::process::Command;

fn temp(name: &str) -> PathBuf {
    let dir =
        std::env::temp_dir().join(format!("observatory-shared-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir.canonicalize().unwrap()
}

fn git(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["-c", "user.name=t", "-c", "user.email=t@t"])
        .args(args)
        .output()
        .unwrap();
    assert!(out.status.success(), "git {args:?}: {out:?}");
    String::from_utf8_lossy(&out.stdout).into_owned()
}

fn write(path: &Path, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

/// A main checkout at `<dir>/repo` with `files` committed, and a fresh
/// worktree of it at `<dir>/wt`.
fn repo(name: &str, files: &[(&str, &str)]) -> (PathBuf, PathBuf, PathBuf) {
    let dir = temp(name);
    let root = dir.join("repo");
    std::fs::create_dir_all(&root).unwrap();
    git(&root, &["init", "-q", "-b", "main"]);
    for (path, text) in files {
        write(&root.join(path), text);
    }
    git(&root, &["add", "-f", "."]);
    git(&root, &["commit", "-q", "-m", "start"]);
    let wt = dir.join("wt");
    git(
        &root,
        &["worktree", "add", "-q", "-b", "task", wt.to_str().unwrap()],
    );
    (dir, root, wt)
}

fn file(path: &str, mode: Mode) -> SharedFile {
    SharedFile {
        path: path.into(),
        mode,
    }
}

fn log(wt: &Path) -> String {
    std::fs::read_to_string(wt.join(".observatory/setup.log")).unwrap()
}

#[test]
fn copy_and_link_put_the_files_in_a_new_worktree() {
    let (dir, root, wt) = repo(
        "place",
        &[(".gitignore", ".env\nnode_modules/\nconfig/dev.env\n")],
    );
    write(&root.join(".env"), "KEY=1\n");
    write(&root.join("config/dev.env"), "DEV=1\n");
    write(&root.join("node_modules/left-pad/index.js"), "pad\n");
    let run = apply(
        &root,
        &wt,
        &[
            file(".env", Mode::Copy),
            file("./config//dev.env", Mode::Copy),
            file("node_modules/", Mode::Link),
        ],
    );
    let link_line = format!(
        "linked node_modules to {}",
        root.join("node_modules").display()
    );
    assert_eq!(
        run,
        SharedRun {
            lines: vec![
                "copied .env".into(),
                "copied config/dev.env".into(),
                link_line.clone(),
            ],
            problems: 0
        }
    );
    // Copies are the worktree's own.
    let env = wt.join(".env");
    assert!(!std::fs::symlink_metadata(&env)
        .unwrap()
        .file_type()
        .is_symlink());
    assert_eq!(std::fs::read_to_string(&env).unwrap(), "KEY=1\n");
    std::fs::write(&env, "KEY=2\n").unwrap();
    assert_eq!(
        std::fs::read_to_string(root.join(".env")).unwrap(),
        "KEY=1\n"
    );
    assert_eq!(
        std::fs::read_to_string(wt.join("config/dev.env")).unwrap(),
        "DEV=1\n"
    );
    // The link points at the main checkout's.
    let nm = wt.join("node_modules");
    assert_eq!(std::fs::read_link(&nm).unwrap(), root.join("node_modules"));
    assert_eq!(
        std::fs::read_to_string(nm.join("left-pad/index.js")).unwrap(),
        "pad\n"
    );
    // `node_modules/` doesn't match a link, so it's excluded; git sees
    // nothing new in the worktree (the log folder is excluded too).
    assert_eq!(git(&wt, &["status", "--porcelain"]), "");
    assert_eq!(
        log(&wt),
        format!("{LOG_HEAD}copied .env\ncopied config/dev.env\n{link_line}\n\n")
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn a_copy_of_a_linked_file_is_the_worktrees_own() {
    let (dir, root, wt) = repo("deref", &[(".gitignore", ".env\n")]);
    // The main checkout's .env links to a file kept beside it, as many do.
    write(&dir.join("secrets/app.env"), "KEY=1\n");
    std::os::unix::fs::symlink(dir.join("secrets/app.env"), root.join(".env")).unwrap();
    let run = apply(&root, &wt, &[file(".env", Mode::Copy)]);
    assert_eq!(run.lines, vec!["copied .env"]);
    let env = wt.join(".env");
    assert!(std::fs::symlink_metadata(&env).unwrap().is_file());
    std::fs::write(&env, "KEY=2\n").unwrap();
    assert_eq!(
        std::fs::read_to_string(dir.join("secrets/app.env")).unwrap(),
        "KEY=1\n"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_missing_source_is_skipped_with_its_line() {
    let (dir, root, wt) = repo("missing", &[("README", "hi\n")]);
    let run = apply(
        &root,
        &wt,
        &[
            file(".env.local", Mode::Copy),
            file("deps/vendor", Mode::Link),
        ],
    );
    assert_eq!(
        run,
        SharedRun {
            lines: vec![
                "skipped .env.local: not in the main checkout".into(),
                "skipped deps/vendor: not in the main checkout".into(),
            ],
            problems: 0
        }
    );
    assert!(std::fs::symlink_metadata(wt.join(".env.local")).is_err());
    assert!(!wt.join("deps").exists());
    assert_eq!(
        log(&wt),
        format!("{LOG_HEAD}skipped .env.local: not in the main checkout\nskipped deps/vendor: not in the main checkout\n\n")
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_file_the_worktree_already_has_is_kept() {
    let (dir, root, wt) = repo("kept", &[("README", "hi\n")]);
    write(&root.join(".env"), "MAIN\n");
    write(&root.join("README"), "main's edit\n");
    write(&wt.join(".env"), "MINE\n");
    #[cfg(unix)]
    std::os::unix::fs::symlink("nowhere", wt.join(".envrc")).unwrap();
    write(&root.join(".envrc"), "use flake\n");
    let run = apply(
        &root,
        &wt,
        &[
            file(".env", Mode::Copy),
            file("README", Mode::Copy),
            file(".envrc", Mode::Link),
        ],
    );
    assert_eq!(
        run.lines,
        vec![
            "kept .env: the worktree already has it",
            "kept README: the worktree already has it",
            "kept .envrc: the worktree already has it",
        ]
    );
    assert_eq!(run.problems, 0);
    assert_eq!(std::fs::read_to_string(wt.join(".env")).unwrap(), "MINE\n");
    assert_eq!(std::fs::read_to_string(wt.join("README")).unwrap(), "hi\n");
    assert_eq!(
        std::fs::read_link(wt.join(".envrc")).unwrap(),
        PathBuf::from("nowhere")
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_path_leaving_the_repo_is_refused_when_saved() {
    for (raw, why) in [
        ("../x", "it leaves the repo"),
        ("a/../../x", "it leaves the repo"),
        ("a/..", "it leaves the repo"),
        ("/etc/x", "it's absolute: give it relative to the repo"),
        ("  /etc/x", "it's absolute: give it relative to the repo"),
        (
            "~/.ssh/id_rsa",
            "it's absolute: give it relative to the repo",
        ),
        ("..\\x", "use / between folders"),
        ("x\0y", "it has a NUL in it"),
        ("", "give a path in the repo, such as .env"),
        ("   ", "give a path in the repo, such as .env"),
        (".", "it names the repo itself"),
        ("./", "it names the repo itself"),
        (".git/config", "that's git's own folder"),
        ("./.git", "that's git's own folder"),
    ] {
        assert_eq!(check_path(raw), Err(why.to_string()), "{raw:?}");
        assert_eq!(
            shared_file_check(raw.into()),
            Err(why.to_string()),
            "{raw:?}"
        );
    }
    assert_eq!(check_path(" ./.env ").as_deref(), Ok(".env"));
    assert_eq!(check_path("node_modules/").as_deref(), Ok("node_modules"));
    assert_eq!(
        check_path("config//dev.env").as_deref(),
        Ok("config/dev.env")
    );
    assert_eq!(check_path("..env").as_deref(), Ok("..env"));
    assert_eq!(check_path(".gitignore").as_deref(), Ok(".gitignore"));
}

#[test]
fn a_path_leaving_the_repo_is_refused_when_run() {
    let (dir, root, wt) = repo("refuse", &[("README", "hi\n")]);
    // Each would find something to copy if it were let through.
    write(&dir.join("secret"), "S\n");
    let run = apply(
        &root,
        &wt,
        &[
            file("../secret", Mode::Copy),
            file("/etc/hostname", Mode::Copy),
            file("sub/../../secret", Mode::Link),
            file("~/secret", Mode::Copy),
            file(".git/config", Mode::Copy),
        ],
    );
    assert_eq!(
        run,
        SharedRun {
            lines: vec![
                "refused ../secret: it leaves the repo".into(),
                "refused /etc/hostname: it's absolute: give it relative to the repo".into(),
                "refused sub/../../secret: it leaves the repo".into(),
                "refused ~/secret: it's absolute: give it relative to the repo".into(),
                "refused .git/config: that's git's own folder".into(),
            ],
            problems: 5
        }
    );
    let mut names: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    assert_eq!(names, ["repo", "secret", "wt"]);
    assert!(!wt.join("etc").exists() && !wt.join("hostname").exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn a_link_on_the_way_is_refused_on_either_side() {
    let (dir, root, wt) = repo("links", &[("README", "hi\n")]);
    let outside = dir.join("outside");
    write(&outside.join("key"), "K\n");
    // The worktree's `sub` (as a repo can commit one) points outside it.
    std::os::unix::fs::symlink(&outside, wt.join("sub")).unwrap();
    write(&root.join("sub/.env"), "E\n");
    // The main checkout's `cfg` points outside it.
    std::os::unix::fs::symlink(&outside, root.join("cfg")).unwrap();
    // A file where a folder would be.
    write(&wt.join("plain"), "x\n");
    write(&root.join("plain/.env"), "E\n");
    let run = apply(
        &root,
        &wt,
        &[
            file("sub/.env", Mode::Copy),
            file("cfg/key", Mode::Copy),
            file("plain/.env", Mode::Link),
        ],
    );
    assert_eq!(
        run,
        SharedRun {
            lines: vec![
                "refused sub/.env: sub in the worktree is a link".into(),
                "refused cfg/key: it goes through a link out of the main checkout".into(),
                "refused plain/.env: plain in the worktree isn't a folder".into(),
            ],
            problems: 3
        }
    );
    assert!(!outside.join(".env").exists());
    assert!(!wt.join("cfg").exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_setup_scripts_output_follows_the_shared_files_lines() {
    let (dir, root, wt) = repo("setup", &[("README", "hi\n")]);
    write(&root.join(".env"), "KEY=1\n");
    apply(&root, &wt, &[file(".env", Mode::Copy)]);
    let run = crate::workspace_hooks::run_setup(
        "cat .env",
        &wt,
        &[],
        "/usr/bin:/bin",
        crate::workspace_hooks::TIMEOUT,
    );
    assert!(run.ok, "{run:?}");
    assert_eq!(
        log(&wt),
        format!("{LOG_HEAD}copied .env\n\n$ cat .env\nKEY=1\n\n[exit 0]\n")
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn suggest_offers_the_ignored_env_files_and_node_modules() {
    let (dir, root, _wt) = repo(
        "suggest",
        &[
            (".gitignore", ".env*\nnode_modules/\n"),
            (".env.example", "KEY=\n"),
        ],
    );
    write(&root.join(".env"), "KEY=1\n");
    write(&root.join(".env.local"), "KEY=2\n");
    write(&root.join("src/.env"), "deep\n");
    write(&root.join("node_modules/x/index.js"), "x\n");
    assert_eq!(
        suggest(&root),
        vec![
            file(".env", Mode::Copy),
            file(".env.local", Mode::Copy),
            file("node_modules", Mode::Link),
        ]
    );
    // Nothing to offer.
    let bare = dir.join("bare");
    std::fs::create_dir_all(&bare).unwrap();
    git(&bare, &["init", "-q"]);
    write(&bare.join(".env.example"), "tracked later\n");
    assert_eq!(suggest(&bare), vec![]);
    let _ = std::fs::remove_dir_all(&dir);
}
