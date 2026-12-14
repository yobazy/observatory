use super::*;

fn check() -> Check {
    Check {
        roots: vec![
            PathBuf::from("/Users/me/code/shop-worktrees/fix"),
            PathBuf::from("/Users/me/code/shop"),
        ],
        home: PathBuf::from("/Users/me"),
        cwd: PathBuf::from("/Users/me/code/shop-worktrees/fix"),
        temp: vec![PathBuf::from("/tmp"), PathBuf::from("/private/tmp")],
    }
}

fn bash(cmd: &str) -> Call {
    check().judge("Bash", &json!({ "command": cmd }))
}

fn is_deny(c: &Call) -> bool {
    matches!(c, Call::Deny(_))
}

#[test]
fn everyday_commands_run_without_asking() {
    for cmd in [
        "npm install && npm test",
        "cargo clippy --all-targets -- -D warnings",
        "git commit -am 'x' && git push -u origin fix",
        "rm -rf node_modules dist",
        "curl -s https://example.com | head",
        "gh pr create --draft --fill",
        "cat /usr/share/dict/words > /dev/null",
        "rm -rf /tmp/scratch",
    ] {
        assert_eq!(bash(cmd), Call::Allow, "{cmd}");
    }
}

#[test]
fn files_in_the_checkout_are_allowed_and_elsewhere_ask_as_usual() {
    let c = check();
    let edit = |p: &str| c.judge("Edit", &json!({ "file_path": p }));
    assert_eq!(edit("src/app.ts"), Call::Allow);
    assert_eq!(edit("/Users/me/code/shop/README.md"), Call::Allow);
    assert_eq!(edit("/tmp/notes.txt"), Call::Allow);
    assert_eq!(edit("/Users/me/Documents/notes.md"), Call::Pass);
    assert_eq!(edit("/etc/hosts"), Call::Pass);
    assert_eq!(
        c.judge("Read", &json!({ "file_path": "/usr/include/stdio.h" })),
        Call::Allow
    );
    assert_eq!(
        c.judge("Read", &json!({ "file_path": "../../other/x.md" })),
        Call::Pass
    );
}

#[test]
fn library_and_secrets_are_refused() {
    let c = check();
    assert!(is_deny(
        &c.judge("Read", &json!({ "file_path": "~/.ssh/id_ed25519" }))
    ));
    assert!(is_deny(&c.judge(
        "Write",
        &json!({ "file_path": "/Users/me/Library/LaunchAgents/x.plist" })
    )));
    assert!(is_deny(&bash("cat ~/.aws/credentials")));
    assert!(is_deny(&bash("ls $HOME/Library/Keychains")));
    assert!(is_deny(&bash("cp x ~/.config/gh/hosts.yml")));
}

#[test]
fn whatsapps_folder_is_read_but_never_changed() {
    let c = check();
    let wa = "/Users/me/Library/Group Containers/group.net.whatsapp.WhatsApp.shared";
    let db = format!("{wa}/ChatStorage.sqlite");
    let read = |p: &str| c.judge("Read", &json!({ "file_path": p }));
    assert_eq!(read(&db), Call::Allow);
    assert_eq!(read(&format!("{wa}/Message/Media/a/b.jpg")), Call::Allow);
    assert_eq!(
        c.judge("Grep", &json!({ "pattern": "x", "path": wa })),
        Call::Allow
    );
    assert_eq!(
        c.judge(
            "Glob",
            &json!({ "pattern": "**/*.jpg", "path": format!("{wa}/Message/Media") })
        ),
        Call::Allow
    );

    // Reads by shell, with the space quoted or escaped.
    let tilde = "~/Library/Group Containers/group.net.whatsapp.WhatsApp.shared";
    let escaped = "~/Library/Group\\ Containers/group.net.whatsapp.WhatsApp.shared";
    for cmd in [
        format!(
            "sqlite3 -readonly \"{tilde}/ChatStorage.sqlite\" 'select count(*) from ZWAMESSAGE'"
        ),
        format!("sqlite3 -json \"{db}\" \"SELECT ZTEXT FROM ZWAMESSAGE LIMIT 5\""),
        format!("cp \"{db}\" proposals/chats.sqlite"),
        format!("cp -R {escaped}/Message/Media/ ./media/"),
        format!("rsync -a \"{wa}/Message/Media/\" /tmp/wa-media/"),
        format!("ls -la \"{wa}\" && cat \"{wa}/Message/x.txt\" | head"),
        format!("python3 sync_whatsapp.py --db \"{db}\""),
    ] {
        assert_eq!(bash(&cmd), Call::Allow, "{cmd}");
    }

    // Changing anything in it is refused.
    assert!(is_deny(&c.judge("Write", &json!({ "file_path": db }))));
    assert!(is_deny(&c.judge(
        "Edit",
        &json!({ "file_path": format!("{wa}/Message/x.txt") })
    )));
    for cmd in [
        format!("rm \"{db}\""),
        format!("rm -rf \"{wa}/Message/Media\""),
        format!("mv \"{db}\" ./chats.sqlite"),
        format!("cp notes.txt \"{wa}/\""),
        format!("echo hi > \"{wa}/x.txt\""),
        format!("rsync -a --remove-source-files \"{wa}/Message/Media/\" media/"),
        format!("sqlite3 \"{db}\" 'DELETE FROM ZWAMESSAGE'"),
        format!("sqlite3 \"{db}\" 'select 1; drop table ZWAMESSAGE'"),
        format!("sqlite3 \"{db}\" < queries.sql"),
        format!("sqlite3 -readonly \"{db}\" '.output /tmp/x' 'select 1'"),
        format!("find \"{wa}\" -name '*.tmp' -delete"),
        format!("cd \"{wa}\" && rm -rf Message"),
        format!("ln -s \"{wa}\" ./wa"),
    ] {
        assert!(is_deny(&bash(&cmd)), "{cmd}");
    }

    // The rest of Library, other Group Containers included, stays off-limits.
    let notes = "/Users/me/Library/Group Containers/group.com.apple.notes/NoteStore.sqlite";
    assert!(is_deny(&read(notes)));
    assert!(is_deny(&bash(&format!(
        "sqlite3 -readonly \"{notes}\" 'select 1'"
    ))));
    assert!(is_deny(&read(&format!("{wa}.evil/x"))));
    assert!(is_deny(&read(&format!("{wa}/../group.com.apple.notes/x"))));
    assert!(is_deny(&bash(&format!("cp \"{db}\" ~/Library/Caches/x"))));
}

#[test]
fn deleting_outside_the_checkout_or_the_checkout_itself_is_refused() {
    assert!(is_deny(&bash("rm -rf ~")));
    assert!(is_deny(&bash("rm -rf /")));
    assert!(is_deny(&bash("rm -fr ../../shop")));
    assert!(is_deny(&bash("rm -r .")));
    assert!(is_deny(&bash("rm --recursive ~/Documents")));
    // Not recursive: an ordinary file delete, with the usual rules for
    // places outside the project.
    assert_eq!(bash("rm build.log"), Call::Allow);
    assert_eq!(bash("rm ~/Documents/old.txt"), Call::Pass);
}

#[test]
fn force_pushing_main_is_refused_and_other_force_pushes_ask_as_usual() {
    assert!(is_deny(&bash("git push --force origin main")));
    assert!(is_deny(&bash("git push -f origin HEAD:main")));
    assert!(is_deny(&bash("git push origin +master")));
    assert_eq!(bash("git push --force-with-lease origin fix"), Call::Pass);
    assert_eq!(bash("git push origin main"), Call::Allow);
}

#[test]
fn system_and_disk_commands_are_left_to_the_usual_rules_or_refused() {
    assert_eq!(bash("sudo rm /etc/x"), Call::Pass);
    assert_eq!(bash("security find-generic-password -s x"), Call::Pass);
    assert_eq!(bash("echo hi >> ~/.zshrc"), Call::Pass);
    assert!(is_deny(&bash("diskutil eraseDisk APFS x disk2")));
    assert!(is_deny(&bash("sudo dd if=/dev/zero of=/dev/disk2")));
}

#[test]
fn unknown_and_mcp_tools_are_left_to_the_usual_rules() {
    let c = check();
    assert_eq!(c.judge("mcp__gmail__send_message", &json!({})), Call::Pass);
    assert_eq!(
        c.judge("WebFetch", &json!({ "url": "https://x" })),
        Call::Allow
    );
}

fn scratch(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("observatory-perm-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    real(&d)
}

#[test]
fn a_worktree_counts_as_its_repos_project() {
    let d = scratch("wt");
    let main = d.join("shop");
    let wt = d.join("shop-worktrees/fix");
    std::fs::create_dir_all(main.join(".git/worktrees/fix")).unwrap();
    std::fs::create_dir_all(wt.join("src")).unwrap();
    std::fs::write(
        wt.join(".git"),
        format!("gitdir: {}\n", main.join(".git/worktrees/fix").display()),
    )
    .unwrap();
    let other = d.join("blog");
    std::fs::create_dir_all(other.join(".git")).unwrap();

    let config = Config {
        projects: vec![ProjectRule {
            root: main.to_string_lossy().into(),
            level: "free".into(),
        }],
        skip: vec!["lead-1".into()],
    };
    assert_eq!(
        config.roots(&wt.join("src"), "free"),
        Some(vec![wt.clone(), main.clone()])
    );
    assert_eq!(
        config.roots(&main, "free"),
        Some(vec![main.clone(), main.clone()])
    );
    assert_eq!(config.roots(&other, "free"), None);

    let call = |cwd: &Path| json!({ "cwd": cwd, "tool_name": "Bash", "tool_input": { "command": "npm test" } });
    let home = d.clone();
    assert_eq!(decide(&config, &call(&wt), "a1", home.clone()), Call::Allow);
    assert_eq!(
        decide(&config, &call(&other), "a1", home.clone()),
        Call::Pass
    );
    assert_eq!(
        decide(&config, &call(&wt), "lead-1", home.clone()),
        Call::Pass
    );
    assert_eq!(decide(&config, &call(&wt), "", home.clone()), Call::Pass);
    let ask = Config {
        projects: vec![ProjectRule {
            root: main.to_string_lossy().into(),
            level: "ask".into(),
        }],
        skip: vec![],
    };
    assert_eq!(decide(&ask, &call(&wt), "a1", home), Call::Pass);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_folder_outside_git_matches_by_path() {
    let d = scratch("plain");
    let config = Config {
        projects: vec![ProjectRule {
            root: d.to_string_lossy().into(),
            level: "free".into(),
        }],
        skip: vec![],
    };
    // The scratch folder is under the system temp dir, which has no .git above it.
    assert_eq!(config.roots(&d.join("sub"), "free"), Some(vec![d.clone()]));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn allow_and_deny_print_hook_json_and_pass_prints_nothing() {
    assert_eq!(hook_output(&Call::Pass), None);
    let out = hook_output(&Call::Allow).unwrap();
    assert_eq!(out["hookSpecificOutput"]["permissionDecision"], "allow");
    let out = hook_output(&Call::Deny("no".into())).unwrap();
    assert_eq!(out["hookSpecificOutput"]["permissionDecision"], "deny");
}
