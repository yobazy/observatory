use super::super::{decide, Kind, Scope, Scopes, Verdict};
use super::{paths, PathWord};
use serde_json::json;
use std::path::Path;

fn read(w: &str) -> PathWord {
    PathWord {
        word: w.into(),
        write: false,
        remove: false,
        glob: false,
    }
}

fn write(w: &str) -> PathWord {
    PathWord {
        word: w.into(),
        write: true,
        remove: false,
        glob: false,
    }
}

fn remove(w: &str) -> PathWord {
    PathWord {
        word: w.into(),
        write: true,
        remove: true,
        glob: false,
    }
}

/// A task thread in `/Users/me/code/shop-worktrees/fix`, as the guard sees it.
fn t1(cmd: &str) -> Verdict {
    let repo = "/Users/me/code/shop";
    let me = Scope {
        id: "t1".into(),
        name: "Thread t1".into(),
        kind: Kind::Task,
        project: "p-shop".into(),
        project_name: "shop".into(),
        roots: vec![repo.into(), format!("{repo}-worktrees")],
        worktree: "w-fix".into(),
        worktree_path: format!("{repo}-worktrees/fix"),
        level: Some(3),
        notes: None,
        guarded: true,
    };
    let all = Scopes {
        agents: vec![me.clone()],
    };
    let call = json!({
        "tool_name": "Bash",
        "tool_input": { "command": cmd },
        "cwd": me.worktree_path,
    });
    decide(&all, &me, &call, Path::new("/Users/me"))
}

#[test]
fn patterns_scripts_and_text_name_no_files() {
    for cmd in [
        "grep -rn \"a/b\" src",
        "grep -rn \"/Users/\" src --include=*.tsx",
        "grep -rn -e \"/\" -e \"^/api\" src",
        "rg -g '*/tests/*' \"/usr/\" src",
        "git grep \"/etc/hosts\"",
        "sed 's/x/y/' src/a.ts",
        "sed -n 's|/usr/local|/opt|p' src/a.ts",
        "awk -F/ '{print $1}' src/a.txt",
        "awk -F / '/\\/Users\\// {print}' src/a.txt",
        "tr / _ < src/a.txt",
        "cut -d / -f 2 src/a.txt",
        "echo \"see / and /Users/me/Documents\"",
        "printf '%s\\n' / ~/Documents",
        "jq '.paths[] | select(startswith(\"/Users\"))' package.json",
        "find . -path '*/node_modules/*' -prune -o -name '*.ts' -print",
        "python3 -c \"print('/Users/me/Documents')\"",
        "perl -ne 'print if m{/etc/}' src/a.txt",
        "cat > notes.md <<'EOF'\nPaths like / and ~/Documents/x and ../../billing\nEOF",
        "gh pr create --title x --body \"$(cat <<'EOF'\nTouches /Users/me/Documents\nEOF\n)\"",
    ] {
        assert_eq!(paths(cmd), vec![], "{cmd}");
    }
}

#[test]
fn files_outside_are_still_named_read_or_written() {
    assert_eq!(paths("grep -rn x ~/Documents"), vec![read("~/Documents")]);
    assert_eq!(paths("rg -f /etc/pats src"), vec![read("/etc/pats")]);
    assert_eq!(
        paths("sed -n 1,5p ../../billing/a"),
        vec![read("../../billing/a")]
    );
    assert_eq!(
        paths("sed -i '' s/a/b/ /etc/hosts"),
        vec![write("/etc/hosts")]
    );
    assert_eq!(
        paths("sed -i.bak -e s/a/b/ /etc/hosts"),
        vec![write("/etc/hosts")]
    );
    assert_eq!(
        paths("cat ~/Documents/x | tr / _"),
        vec![read("~/Documents/x")]
    );
    assert_eq!(paths("rm -rf /"), vec![remove("/")]);
    assert_eq!(
        paths("cp ~/.zshrc /usr/local/etc/z"),
        vec![read("~/.zshrc"), write("/usr/local/etc/z")]
    );
    assert_eq!(paths("echo hi > /etc/motd"), vec![write("/etc/motd")]);
    assert_eq!(paths("echo hi >>/etc/motd"), vec![write("/etc/motd")]);
    assert_eq!(paths("find / -name x -delete"), vec![remove("/")]);
    assert_eq!(paths("sudo -n tee /etc/hosts"), vec![write("/etc/hosts")]);
    assert_eq!(paths("cd /"), vec![read("/")]);
    let glob = PathWord {
        glob: true,
        ..read("/usr/lib/x*")
    };
    assert_eq!(paths("ls /usr/lib/x*"), vec![glob]);
    assert_eq!(t1("ls /usr/lib/x*"), Verdict::Allow);
}

#[test]
fn a_thread_reads_with_slashes_in_patterns_without_asking() {
    for cmd in [
        "grep -rn \"a/b\" src",
        "grep -rn \"/Users/\" src --include=*.tsx",
        "sed 's/x/y/' src/a.ts",
        "sed -n '1,20p' src/a.ts | tr / _",
        "rg \"=/\" src",
        "ls /",
        "find . -name '*.rs' -path '*/src/*'",
        "cat <<'EOF' > notes/plan.md\nmove /Users/me/Documents/x\nEOF",
    ] {
        assert_eq!(t1(cmd), Verdict::Allow, "{cmd}");
    }
}

#[test]
fn a_thread_still_asks_before_reading_writing_or_deleting_outside() {
    for cmd in [
        "grep -rn x ~/Documents",
        "cat ../../billing/README.md",
        "rm -rf /",
        "rm -rf /usr/local/lib/x",
        "cp src/a.ts /etc/a.ts",
        "echo x > /etc/motd",
        "sed -i '' s/a/b/ /etc/hosts",
        "find / -name x -delete",
        "cd ~/Documents",
    ] {
        let v = t1(cmd);
        let Verdict::Ask(why) = &v else {
            panic!("{cmd}: {v:?}")
        };
        assert!(why.starts_with("Leaving shop: "), "{why}");
    }
    // Scratch folders still take writes.
    assert_eq!(t1("cargo test > /dev/null 2> /tmp/err"), Verdict::Allow);
}

#[test]
fn deleting_moving_away_or_emptying_a_file_is_a_removal() {
    for (cmd, want) in [
        ("rm -f ~/n/a.md", vec![remove("~/n/a.md")]),
        ("truncate -s 0 ~/n/a.md", vec![remove("~/n/a.md")]),
        (
            "mv ~/n/a.md /tmp/a",
            vec![remove("~/n/a.md"), write("/tmp/a")],
        ),
        (
            "mv /tmp/a ~/n/a.md",
            vec![remove("/tmp/a"), write("~/n/a.md")],
        ),
        (
            "cp /dev/null ~/n/a.md",
            vec![read("/dev/null"), remove("~/n/a.md")],
        ),
        ("> ~/n/a.md", vec![remove("~/n/a.md")]),
        (": > ~/n/a.md", vec![remove("~/n/a.md")]),
        ("true >~/n/a.md", vec![remove("~/n/a.md")]),
        // Writing what a command prints, or adding to the end, isn't.
        ("echo hi > ~/n/a.md", vec![write("~/n/a.md")]),
        (": >> ~/n/a.md", vec![write("~/n/a.md")]),
        (
            "cp /tmp/a ~/n/a.md",
            vec![read("/tmp/a"), write("~/n/a.md")],
        ),
    ] {
        assert_eq!(paths(cmd), want, "{cmd}");
    }
}

#[test]
fn a_command_that_waits_for_its_turn_names_the_same_files() {
    assert_eq!(
        paths("observatory heavy --kind build -- cp a.txt /Users/me/code/blog/b.txt"),
        paths("cp a.txt /Users/me/code/blog/b.txt")
    );
    let calls =
        super::super::nebula_calls("observatory heavy -- nebula spawn --project 'bill ing' x");
    assert_eq!(
        calls,
        super::super::nebula_calls("nebula spawn --project 'bill ing' x")
    );
    assert_eq!(calls.len(), 1);
    // Said to nebula, it hides nothing: the project is still seen.
    let calls =
        super::super::nebula_calls("nebula spawn fix observatory heavy --project billing -- it");
    assert_eq!(calls[0].project.as_deref(), Some("billing"));
}
