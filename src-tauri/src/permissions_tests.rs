use super::*;
use places::guarded_in;

/// The verdict outside bypass mode, as before S113.
fn decide(config: &Config, call: &Value, agent: &str, home: PathBuf) -> Call {
    verdict(Ok(config), call, agent, &home, None)
}

fn check() -> Check {
    Check {
        roots: vec![
            PathBuf::from("/Users/me/code/shop-worktrees/fix"),
            PathBuf::from("/Users/me/code/shop"),
        ],
        home: PathBuf::from("/Users/me"),
        cwd: PathBuf::from("/Users/me/code/shop-worktrees/fix"),
        temp: vec![PathBuf::from("/tmp"), PathBuf::from("/private/tmp")],
        branch: Some("fix".into()),
        ..Check::default()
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
fn files_in_the_checkout_elsewhere_in_home_and_outside_it_are_allowed() {
    let c = check();
    let edit = |p: &str| c.judge("Edit", &json!({ "file_path": p }));
    assert_eq!(edit("src/app.ts"), Call::Allow);
    assert_eq!(edit("/Users/me/code/shop/README.md"), Call::Allow);
    assert_eq!(edit("/tmp/notes.txt"), Call::Allow);
    assert_eq!(edit("/Users/me/Documents/notes.md"), Call::Allow);
    assert_eq!(edit("/etc/hosts"), Call::Allow);
    assert_eq!(
        c.judge("Write", &json!({ "file_path": "/usr/local/bin/x" })),
        Call::Allow
    );
    assert_eq!(
        c.judge("Read", &json!({ "file_path": "/usr/include/stdio.h" })),
        Call::Allow
    );
    assert_eq!(
        c.judge("Read", &json!({ "file_path": "../../other/x.md" })),
        Call::Allow
    );
}

#[test]
fn a_run_free_thread_leaves_the_project_for_the_rest_of_your_home() {
    let c = check();
    assert_eq!(
        c.judge("Write", &json!({ "file_path": "~/notes/x.md" })),
        Call::Allow
    );
    assert_eq!(
        c.judge("Read", &json!({ "file_path": "~/other-repo/README.md" })),
        Call::Allow
    );
    assert_eq!(
        c.judge(
            "NotebookEdit",
            &json!({ "notebook_path": "/Users/me/lab/a.ipynb" })
        ),
        Call::Allow
    );
    assert_eq!(
        c.judge("Grep", &json!({ "path": "/Users/me/other-repo" })),
        Call::Allow
    );
    assert_eq!(
        c.judge("Glob", &json!({ "path": "~/Documents" })),
        Call::Allow
    );
    assert_eq!(bash("cp a ~/Desktop/"), Call::Allow);
    assert_eq!(bash("cat $HOME/other-repo/package.json"), Call::Allow);
    // Still off limits.
    assert!(is_deny(&c.judge(
        "Read",
        &json!({ "file_path": "~/Library/Mail/x.emlx" })
    )));
    assert!(is_deny(
        &c.judge("Write", &json!({ "file_path": "~/.ssh/config" }))
    ));
    assert!(is_deny(&bash("rm -rf ~/other-repo")));
    assert!(is_deny(&bash("git push -f origin main")));
    assert!(is_deny(&bash("sudo cp a ~/Desktop/")));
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
fn changing_startup_files_claude_settings_or_gitconfig_is_refused_and_reading_them_is_allowed() {
    let c = check();
    let call = |tool: &str, p: &str| c.judge(tool, &json!({ "file_path": p }));
    for p in [
        "~/.zshrc",
        "~/.zprofile",
        "~/.zshenv",
        "~/.bashrc",
        "~/.bash_profile",
        "~/.profile",
        "~/.config/fish/config.fish",
        "~/.claude/settings.json",
        "~/.claude/settings.local.json",
        "~/.claude/hooks/guard.sh",
        "/Users/me/.gitconfig",
        // A checkout's local Claude settings could turn the hooks off.
        "/Users/me/code/shop/.claude/settings.local.json",
        ".claude/settings.local.json",
    ] {
        assert!(is_deny(&call("Write", p)), "{p}");
        assert!(is_deny(&call("Edit", p)), "{p}");
        assert!(is_deny(&call("MultiEdit", p)), "{p}");
        assert_eq!(call("Read", p), Call::Allow, "{p}");
    }
    // Their neighbours are ordinary files in your home.
    for p in [
        "~/.zshrc.bak",
        "~/.config/fishy/x",
        "~/.claude/projects/x.md",
        "~/notes/.bashrc",
        ".claude/commands/ship.md",
        ".claude/agents/reviewer.md",
        // A checkout's shared settings and hook scripts are the project's
        // own; the launch's `--settings` keeps Run free's hook on over them.
        ".claude/settings.json",
        "/Users/me/code/shop-worktrees/fix/.claude/hooks/pre.sh",
    ] {
        assert_eq!(call("Write", p), Call::Allow, "{p}");
    }

    for cmd in [
        "echo 'export X=1' >> ~/.zshrc",
        "echo x>>~/.bashrc",
        "sed -i '' s/a/b/ $HOME/.bash_profile",
        "cp evil.json ~/.claude/settings.json",
        "rm ~/.claude/hooks/guard.sh",
        "printf x | tee -a ~/.config/fish/config.fish",
        "python3 fix.py --out=${HOME}/.claude/settings.local.json",
        "git config --global core.hooksPath /tmp/h",
        "npm test && git config --system alias.x '!sh'",
        "cat ~/.zshrc",
    ] {
        assert!(is_deny(&bash(cmd)), "{cmd}");
    }
    for cmd in [
        "git config user.email me@example.com",
        "git config --global --get user.name",
        "git config --global --list",
        "git log --format=%H -- config",
    ] {
        assert_eq!(bash(cmd), Call::Allow, "{cmd}");
    }

    // A project at your home doesn't let them through either.
    let home = Check {
        roots: vec![PathBuf::from("/Users/me")],
        home: PathBuf::from("/Users/me"),
        cwd: PathBuf::from("/Users/me"),
        temp: vec![],
        branch: None,
        ..Check::default()
    };
    assert!(is_deny(
        &home.judge("Write", &json!({ "file_path": ".zshrc" }))
    ));
    assert!(is_deny(&home.judge(
        "Edit",
        &json!({ "file_path": ".claude/settings.json" })
    )));
}

#[test]
fn claudes_settings_folder_is_guarded_where_claude_config_dir_puts_it() {
    let home = Path::new("/Users/me");
    let dev = Path::new("/Users/me/work/claude-dev");
    let at = |p: &str, claude: Option<&Path>| guarded_in(home, claude, &[], Path::new(p));
    assert!(at("/Users/me/work/claude-dev/settings.json", Some(dev)));
    assert!(at("/Users/me/work/claude-dev/hooks/x.sh", Some(dev)));
    assert!(at("/Users/me/work/claude-dev/.claude.json", Some(dev)));
    assert!(!at("/Users/me/work/claude-dev/settings.json", None));
    assert!(!at("/Users/me/work/claude-dev/projects/x.md", Some(dev)));
    // ~/.claude stays guarded with the folder moved.
    assert!(at("/Users/me/.claude/settings.json", Some(dev)));
    assert!(at("/Users/me/.claude.json", None));
}

#[test]
fn library_and_secrets_stay_refused_inside_a_project_or_temp_folder_around_them() {
    let c = Check {
        roots: vec![PathBuf::from("/Users/me")],
        home: PathBuf::from("/Users/me"),
        cwd: PathBuf::from("/Users/me"),
        temp: vec![PathBuf::from("/Users")],
        branch: None,
        ..Check::default()
    };
    assert!(is_deny(
        &c.judge("Read", &json!({ "file_path": "~/.ssh/id_ed25519" }))
    ));
    assert!(is_deny(&c.judge(
        "Write",
        &json!({ "file_path": "~/Library/LaunchAgents/x.plist" })
    )));
    assert!(is_deny(
        &c.judge("Bash", &json!({ "command": "rm -rf ~/.aws" }))
    ));
    assert_eq!(
        c.judge("Write", &json!({ "file_path": "~/notes/x.md" })),
        Call::Allow
    );
}

#[test]
fn deleting_outside_the_checkout_or_the_checkout_itself_is_refused() {
    assert!(is_deny(&bash("rm -rf ~")));
    assert!(is_deny(&bash("rm -rf /")));
    assert!(is_deny(&bash("rm -fr ../../shop")));
    assert!(is_deny(&bash("rm -r .")));
    assert!(is_deny(&bash("rm --recursive ~/Documents")));
    // Not recursive: an ordinary file delete, in your home too.
    assert_eq!(bash("rm build.log"), Call::Allow);
    assert_eq!(bash("rm ~/Documents/old.txt"), Call::Allow);
}

#[test]
fn force_pushing_main_is_refused_and_other_force_pushes_are_allowed() {
    assert!(is_deny(&bash("git push --force origin main")));
    assert!(is_deny(&bash("git push -f origin HEAD:main")));
    assert!(is_deny(&bash("git push origin +master")));
    assert_eq!(bash("git push --force-with-lease origin fix"), Call::Allow);
    assert_eq!(bash("git push origin main"), Call::Allow);
}

#[test]
fn sudo_the_keychain_and_stopping_the_machine_are_refused_and_other_system_programs_run() {
    for cmd in [
        "sudo rm /etc/x",
        "sudo -n true",
        "/usr/bin/sudo ls",
        "su - root",
        "doas ls",
        "security find-generic-password -s x -w",
        "npm test && security dump-keychain",
        "env FOO=1 sudo ls",
        "xargs -I{} sudo rm {}",
        "timeout 10 sudo ls",
        "nice -n 5 sudo make install",
        "echo $(sudo cat /etc/shadow)",
        "sh -c 'sudo ls'",
        "bash -lc \"security find-internet-password\"",
        "eval sudo ls",
        "shutdown -h now",
        "reboot",
        "systemctl reboot",
        "launchctl reboot",
        "sudo dd if=/dev/zero of=/dev/disk2",
        "diskutil eraseDisk APFS x disk2",
    ] {
        assert!(is_deny(&bash(cmd)), "{cmd}");
    }
    let Call::Deny(why) = bash("sudo ls") else {
        unreachable!()
    };
    assert_eq!(why, "Run free never runs `sudo`: it runs commands as root.");
    for cmd in [
        "osascript -e 'display notification \"done\"'",
        "defaults write com.apple.dock autohide -bool true",
        "launchctl load ~/x.plist",
        "crontab -l",
        "chown me:staff build/out",
        // Naming one isn't running it.
        "grep -rn security src/",
        "git commit -m 'Explain why sudo is refused'",
        "man shutdown",
        "systemctl status nginx",
    ] {
        assert_eq!(bash(cmd), Call::Allow, "{cmd}");
    }
}

#[test]
fn mcp_tools_skills_and_unknown_tools_run_and_questions_are_left_to_you() {
    let c = check();
    for tool in [
        "mcp__gmail__send_message",
        "mcp__claude-in-chrome__navigate",
        "Skill",
        "SlashCommand",
        "SomeToolFromNextMonth",
        "WebFetch",
        "Task",
    ] {
        assert_eq!(
            c.judge(tool, &json!({ "url": "https://x" })),
            Call::Allow,
            "{tool}"
        );
    }
    assert_eq!(c.judge("AskUserQuestion", &json!({})), Call::Pass);
    assert_eq!(c.judge("ExitPlanMode", &json!({})), Call::Pass);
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
            lead: None,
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
            lead: None,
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
            lead: None,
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
