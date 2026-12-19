//! The limits on Observatory's own files in `~/Library` (permissions_app.rs):
//! what's named is read, its keys never are, and nothing is changed.

use super::super::{Call, Check};
use super::library_refusal;
use serde_json::json;
use std::path::{Path, PathBuf};

const APP: &str = "/Users/me/Library/Application Support/dev.bazil.observatory";
const LOG: &str = "~/Library/Logs/Observatory Dev live.log";
/// What's refused by name, and what stands for a file added later.
const KEYS: &[&str] = &[
    "push-vapid.json",
    "push-vapid.tmp",
    "push-subscriptions.json",
    "push-subscriptions.tmp",
    "paired-devices.json",
    "paired-devices.tmp",
    "pair-offers.json",
    "pair-offers.tmp",
    "machine-tokens.json",
    "machine-tokens.json.tmp",
    "a-secret-added-later.json",
];

fn check() -> Check {
    Check {
        roots: vec![PathBuf::from("/Users/me/code/shop")],
        home: PathBuf::from("/Users/me"),
        cwd: PathBuf::from("/Users/me/code/shop"),
        temp: vec![PathBuf::from("/tmp")],
        ..Check::default()
    }
}

/// Whether the limits and the scope guard's reading both refuse it.
fn refused(cmd: &str) -> bool {
    let cwd = Path::new("/Users/me/code/shop");
    let scope = library_refusal(&[cwd.to_path_buf()], Path::new("/Users/me"), cwd, cmd);
    let limits = check().judge("Bash", &json!({ "command": cmd }));
    matches!(limits, Call::Deny(_)) && scope.is_some()
}

fn allowed(cmd: &str) -> bool {
    let cwd = Path::new("/Users/me/code/shop");
    let scope = library_refusal(&[cwd.to_path_buf()], Path::new("/Users/me"), cwd, cmd);
    let limits = check().judge("Bash", &json!({ "command": cmd }));
    assert_eq!((&limits, &scope), (&Call::Allow, &None), "{cmd}");
    true
}

fn all_refused(cmds: &[String]) {
    for cmd in cmds {
        assert!(refused(cmd), "{cmd}");
    }
}

#[test]
fn logs_settings_moments_and_pastes_are_read() {
    let c = check();
    for f in [
        format!("{APP}/permissions.json"),
        format!("{APP}/dev/desktop.json"),
        format!("{APP}/dev/permission-log.jsonl"),
        format!("{APP}/usage-log.jsonl"),
        format!("{APP}/moments/2026-12-03/moment.json"),
        format!("{APP}/pastes/paste-1.txt"),
        LOG.to_string(),
        "~/Library/Caches/dev.bazil.observatory/daemon-start.log".into(),
    ] {
        let v = c.judge("Read", &json!({ "file_path": f }));
        assert_eq!(v, Call::Allow, "{f}");
    }
    let grep = json!({ "pattern": "deny", "path": format!("{APP}/moments") });
    assert_eq!(c.judge("Grep", &grep), Call::Allow);
    let escaped = "~/Library/Application\\ Support/dev.bazil.observatory";
    for cmd in [
        format!("cat \"{APP}/permissions.json\" | jq '.projects'"),
        format!("tail -n 100 \"{LOG}\""),
        format!("cd src && grep -n 'deny$' {escaped}/dev/permission-log.jsonl | tail -5"),
        format!("ls -la \"{APP}/moments\""),
        format!("sed -n '1,20p' \"{APP}/dev/desktop.json\" | sort | uniq -c"),
        format!("find \"{APP}/moments\" -name moment.json"),
        format!("cat \"{APP}\"/moments/*/moment.json"),
        format!("grep -r deny \"{APP}/moments\""),
        format!("cp -R \"{APP}/moments/2026-12-03\" /tmp/moment"),
        format!("wc -l < \"{APP}/permission-log.jsonl\""),
        format!("timeout 5 tail -f \"{LOG}\""),
    ] {
        assert!(allowed(&cmd));
    }
}

#[test]
fn its_keys_are_refused_by_every_tool_and_by_default() {
    let c = check();
    for dir in [APP.to_string(), format!("{APP}/dev")] {
        for k in KEYS {
            let f = format!("{dir}/{k}");
            for (tool, arg) in [("Read", "file_path"), ("Grep", "path"), ("Glob", "path")] {
                let v = c.judge(tool, &json!({ arg: f }));
                assert!(matches!(v, Call::Deny(_)), "{tool} {f}");
            }
            all_refused(&[
                format!("cat \"{f}\""),
                format!("cp \"{f}\" /tmp/x"),
                format!("jq . < \"{f}\""),
                format!("cat \"{dir}/moments/../{k}\""),
            ]);
        }
    }
}

#[test]
fn nothing_that_reaches_a_key_by_folder_gets_there() {
    let c = check();
    for dir in [APP.to_string(), format!("{APP}/dev")] {
        for tool in ["Grep", "Glob"] {
            let v = c.judge(tool, &json!({ "pattern": "x", "path": dir }));
            assert!(matches!(v, Call::Deny(_)), "{tool} {dir}");
        }
        all_refused(&[
            format!("grep -r private \"{dir}\""),
            format!("rg private \"{dir}\""),
            format!("cp -R \"{dir}\" /tmp/x"),
            format!("rsync -a \"{dir}/\" /tmp/x"),
            format!("ditto \"{dir}\" /tmp/x"),
            format!("tar czf /tmp/x.tgz \"{dir}\""),
            format!("tar czf /tmp/x.tgz -C \"{dir}\" ."),
            format!("zip -r /tmp/x.zip \"{dir}\""),
            format!("tar czf /tmp/x.tgz \"{dir}/moments\""),
            format!("find \"{dir}\" -type f"),
            format!("cat \"{dir}\"/*.json"),
            format!("cat \"{dir}\"/push*"),
            format!("cat \"{dir}\"/p[u]sh-vapid.json"),
            format!("cat \"{dir}\"/{{permissions,push-vapid}}.json"),
            format!("cat \"{dir}\"/moments/*/../../push-vapid.json"),
            format!("cd \"{dir}\" && cat push-vapid.json"),
            format!("cd \"{dir}/moments\" && cat ../push-vapid.json"),
        ]);
    }
    let many = format!("{}push-vapid", "permissions,".repeat(40));
    all_refused(&[
        format!("cat \"{APP}\"/{{{many}}}.json"),
        "cat ~/Library/Application*/dev.b*/push-vapid.json".into(),
        "cat ~/library/app*/dev.b*/push-vapid.json".into(),
        "cat ~/library/application\\ support/dev.bazil.observatory/push-vapid.json".into(),
        "cat /System/Volumes/Data/Users/me/Library/Application\\ Support/dev.bazil.observatory/push-vapid.json".into(),
    ]);
}

#[test]
fn a_key_named_as_the_line_runs_is_refused() {
    let perms = format!("{APP}/permissions.json");
    let moments = format!("{APP}/moments");
    all_refused(&[
        format!("cat \"{APP}/$F\""),
        format!("cat \"{moments}/$F\""),
        format!("for f in push-vapid.json; do cat \"{APP}/$f\"; done"),
        format!("D=\"{APP}\"; cat \"$D/push-vapid.json\""),
        format!("export D=\"{APP}\"; cat \"$D/push-vapid.json\""),
        "S=\"$HOME/Library/Application Support\"; cat \"$S/dev.bazil.observatory/push-vapid.json\""
            .into(),
        format!("cat \"$(dirname \"{perms}\")/push-vapid.json\""),
        format!("cat \"$(ls \"{perms}\" | sed s/permissions/push-vapid/)\""),
        format!("ls \"{perms}\" | sed s/permissions/push-vapid/ | xargs cat"),
        format!("ls \"{perms}\" | sed s/permissions/push-vapid/ | tar cT - -f /tmp/x"),
        format!("ls \"{perms}\" | sed 's/.*/cat &/e'"),
        format!("ls \"{perms}\" | while read -r f; do cat \"${{f%/*}}/push-vapid.json\"; done"),
        format!("echo ../push-vapid.json | xargs -I{{}} cat \"{moments}/{{}}\""),
        format!("env -C \"{moments}\" cat ../push-vapid.json"),
        format!("find \"{moments}\" -maxdepth 0 -execdir cat push-vapid.json ';'"),
        format!("sh -c 'cat \"{APP}/push-vapid.json\"'"),
        format!("sed -n 'r {APP}/push-vapid.json' README.md"),
        format!("sed '1e cat \"{APP}/push-vapid.json\"' README.md"),
        "cat $X/dev.bazil.observatory/push-vapid.json".into(),
    ]);
}

#[test]
fn a_folder_named_like_the_apps_isnt_the_apps() {
    let c = check();
    for f in [
        "~/Library/Application Support/ObservatoryPro/desktop.json",
        "~/Library/Application Support/dev.bazil.observatory.other/permissions.json",
        "~/Library/Application Support/Observatory Dev/import-backup/1/push-vapid.json",
        "~/Library/Logs/ObservatoryPro.log",
        "~/Library/Keychains/login.keychain-db",
        "~/Library/Preferences/dev.bazil.observatory.plist",
        "~/Library/Application Support/Google/Chrome/Default/Cookies",
        "~/Library/Application Support/dev.bazil.observatory/../Google/x",
    ] {
        let v = c.judge("Read", &json!({ "file_path": f }));
        assert!(matches!(v, Call::Deny(_)), "{f}");
        assert!(refused(&format!("cat \"{f}\"")), "{f}");
    }
    for cmd in [
        "cat ~/Library/Logs/DiagnosticReports/x.ips",
        "ls ~/Library/Logs/*",
        "cat ~/Library/Logs/Observatory*",
    ] {
        assert!(refused(cmd), "{cmd}");
    }
    let keychain = json!({ "command": "security find-generic-password -s x" });
    assert!(matches!(c.judge("Bash", &keychain), Call::Deny(_)));
}

#[test]
fn none_of_it_is_changed_or_run() {
    let c = check();
    let perms = format!("{APP}/permissions.json");
    for tool in ["Write", "Edit", "MultiEdit", "mcp__fs__write"] {
        let v = c.judge(tool, &json!({ "file_path": perms, "path": perms }));
        assert!(matches!(v, Call::Deny(_)), "{tool}");
    }
    all_refused(&[
        format!("echo '{{}}' > \"{perms}\""),
        format!("echo x >> \"{LOG}\""),
        format!("sed -i '' 's/ask/free/' \"{perms}\""),
        format!("sed -I '' 's/ask/free/' \"{perms}\""),
        format!("sed -ni 's/a/b/p' \"{perms}\""),
        format!("sed -n 'w /tmp/x' \"{perms}\""),
        format!("sed '1e touch /tmp/z' \"{perms}\""),
        format!("sed -f x.sed \"{perms}\""),
        format!("sed -n 'w {perms}' /tmp/x"),
        format!("sed 's/a/b/w {perms}' /tmp/x"),
        format!("rm -rf \"{APP}/moments\""),
        format!("mv \"{perms}\" /tmp/p.json"),
        format!("cp /tmp/x \"{perms}\""),
        format!("cp -l \"{perms}\" /tmp/p.json"),
        format!("cp -t \"{APP}/moments\" /tmp/x"),
        format!("ln \"{perms}\" /tmp/p.json"),
        format!("ln -s \"{APP}/push-vapid.json\" x && cat x"),
        format!("cat x | tee \"{perms}\""),
        format!("chmod +x \"{APP}/run-free-claude\""),
        format!("bash \"{APP}/pastes/run.sh\""),
        format!("python3 edit.py \"{perms}\""),
        format!("find \"{APP}/moments\" -name '*.json' -delete"),
        format!("ls \"{APP}/moments\" | xargs rm"),
        format!("rg --pre ./x.sh deny \"{APP}/moments\""),
        format!("tree -o \"{perms}\" /tmp"),
        format!("script \"{perms}\" cat \"{perms}\""),
    ]);
}

/// A sed script's `w` and `e` got past the limits whatever file they named.
#[test]
fn a_sed_script_writes_and_runs_nothing_thats_refused() {
    let bash = |cmd: &str| check().judge("Bash", &json!({ "command": cmd }));
    for cmd in [
        "sed -n 'w /Users/me/.zshrc' notes.txt",
        "sed 's/a/b/w /Users/me/.claude/settings.json' notes.txt",
        "sed 'r /Users/me/.ssh/id_ed25519' notes.txt",
        "sed '1e sudo rm -rf /' notes.txt",
        "sed 's/a/b/e' notes.txt",
    ] {
        assert!(matches!(bash(cmd), Call::Deny(_)), "{cmd}");
    }
    for cmd in [
        "sed -i '' 's/a/b/g' src/x.ts",
        "sed -i s/a/b/ src/env.ts",
        "sed -n 'w out.txt' src/x.ts",
        "sed -E \"s/$A/b/\" src/x.ts",
        "git ls-files | xargs sed -i 's/a/b/'",
    ] {
        assert_eq!(bash(cmd), Call::Allow, "{cmd}");
    }
}

#[cfg(unix)]
#[test]
fn a_link_to_a_key_is_refused_wherever_it_is() {
    let home = std::env::temp_dir().join(format!("obs-app-{}", std::process::id()));
    let home = {
        std::fs::create_dir_all(&home).unwrap();
        std::fs::canonicalize(home).unwrap()
    };
    let app = home.join("Library/Application Support/dev.bazil.observatory");
    let shop = home.join("code/shop");
    std::fs::create_dir_all(app.join("moments/one")).unwrap();
    std::fs::create_dir_all(&shop).unwrap();
    std::fs::write(app.join("push-vapid.json"), "{}").unwrap();
    std::fs::write(app.join("moments/one/moment.json"), "{}").unwrap();
    let link = app.join("moments/one/x.json");
    std::os::unix::fs::symlink(app.join("push-vapid.json"), &link).unwrap();
    std::os::unix::fs::symlink(app.join("push-vapid.json"), shop.join("x")).unwrap();
    let c = Check {
        roots: vec![shop.clone()],
        home: home.clone(),
        cwd: shop.clone(),
        temp: vec![],
        ..Check::default()
    };
    let ok = app.join("moments/one/moment.json");
    assert_eq!(c.judge("Read", &json!({ "file_path": ok })), Call::Allow);
    for f in [&link, &shop.join("x")] {
        let v = c.judge("Read", &json!({ "file_path": f }));
        assert!(matches!(v, Call::Deny(_)), "{}", f.display());
    }
    let moments = app.join("moments");
    for cmd in [
        format!("cat \"{}\"", link.display()),
        format!("grep -R k \"{}\"", moments.display()),
        format!("cp -RL \"{}\" /tmp/x", moments.display()),
        format!("cat \"{}\"/*/x.json", moments.display()),
        "cat x".to_string(),
    ] {
        let v = c.judge("Bash", &json!({ "command": cmd }));
        assert!(matches!(v, Call::Deny(_)), "{cmd}");
        assert!(
            library_refusal(std::slice::from_ref(&shop), &home, &shop, &cmd).is_some(),
            "{cmd}"
        );
    }
    std::fs::remove_dir_all(&home).unwrap();
}
