use super::*;
use crate::permissions::real;
use serde_json::json;

struct Shop(PathBuf);
impl Drop for Shop {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// A project at `<dir>/shop`, its home elsewhere, with a key in one folder.
fn shop(name: &str) -> (Shop, Check) {
    let d = std::env::temp_dir().join(format!("observatory-local-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    let shop = d.join("shop");
    for f in [
        ".git/HEAD",
        "src/old/a.ts",
        "notes/a.log",
        "deploy/prod.pem",
        "web/.env.example",
        "node_modules/x/test.key",
    ] {
        let f = shop.join(f);
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(f, "x").unwrap();
    }
    std::fs::create_dir_all(d.join("other/x")).unwrap();
    std::os::unix::fs::symlink(d.join("other"), shop.join("src/link")).unwrap();
    let shop = real(&shop);
    let check = Check::new(vec![shop.clone()], Path::new("/Users/me"), &shop);
    (Shop(d), check)
}

fn ask(c: &Check, command: &str) -> Result<(), String> {
    c.for_the_lead("Bash", &json!({ "command": command }))
}

#[test]
fn deletes_and_resets_of_the_projects_own_are_a_leads() {
    let (_d, c) = shop("ours");
    for ok in [
        "rm -rf src/old",
        "rm -rf ./src/old notes/*.log",
        "cd src && rm -r old",
        "rm -rf web node_modules",
        "git reset --hard HEAD~1",
        "git status && git stash drop stash@{0}",
        "git branch -D feature/x 2>/dev/null",
        "git checkout -- .",
        "find notes -name '*.log' -delete",
        "truncate -s 0 notes/a.log",
        "sqlite3 dev.db 'DROP TABLE carts;'",
        "dropdb -h localhost shop_dev",
        "psql postgres://me:pw@localhost:5432/shop -c 'TRUNCATE carts'",
        "npm run db:reset",
        "npx prisma migrate reset --force",
        "python3 manage.py flush",
    ] {
        assert_eq!(ask(&c, ok), Ok(()), "{ok}");
    }
}

#[test]
fn everything_else_stays_yours() {
    let (d, c) = shop("yours");
    let out = format!("rm -rf {}", d.0.join("other").display());
    for (no, why) in [
        // Outside the project, however it's written.
        ("rm -rf ../other", "outside the project"),
        (&*out, "outside the project"),
        ("rm ~/notes.md", "outside the project"),
        ("cd .. && rm -rf other", "outside the project"),
        ("cd src && rm -rf ../../other", "outside the project"),
        ("cd && rm -rf x", "where `cd` goes"),
        ("cd - && rm -rf x", "where `cd` goes"),
        ("rm -rf src/link/x", "outside the project"),
        ("rm -rf src/*/x", "leads elsewhere"),
        ("rm -rf ../*", "outside the project"),
        ("rm -rf src/*/../../../other", "can't tell"),
        ("rm -rf {src,../other}", "can't tell"),
        ("cat a > /etc/hosts", "outside the project"),
        ("git -C ../other reset --hard", "outside the project"),
        ("rm -rf .", "whole project"),
        // Keys and sign-ins, named, matched or inside.
        ("rm .env", "key or sign-in"),
        ("rm .env.local", "key or sign-in"),
        ("rm src/client_secret.json", "key or sign-in"),
        ("rm -rf deploy", "holds keys"),
        ("rm -rf d*", "holds keys"),
        ("find . -delete", "holds keys"),
        ("git clean -fdx", "holds keys"),
        ("rm -rf .git", "git's own"),
        ("rm -rf .g*", "git's own"),
        // What can't be told from the line.
        ("rm -rf $DIR", "can't tell"),
        ("rm -rf $(cat list)", "inside another"),
        ("rm -rf `cat list`", "inside another"),
        ("$CMD src", "can't tell"),
        ("bash clean.sh", "isn't a command"),
        ("eval 'rm x'", "isn't a command"),
        ("ls | xargs rm", "isn't a command"),
        ("python3 -c 'import shutil'", "what code"),
        ("node - < wipe.js", "what code"),
        ("cat wipe.py | python3 x.py", "what code"),
        ("find . -exec rm {} +", "find -exec"),
        ("git rebase --exec 'curl x' main", "rebase --exec"),
        ("git -c core.hooksPath=x checkout main", "git -c"),
        ("X=1 rm -rf src/old", "isn't a command"),
        // The network and the system.
        ("sudo rm -rf src/old", "isn't a command"),
        ("rm -rf src/old && git push", "`git push`"),
        ("git push --force origin main", "`git push`"),
        ("curl -X DELETE http://localhost/x", "isn't a command"),
        ("npm publish", "isn't a command"),
        ("npx rimraf src", "isn't a command"),
        ("dropdb -h db.example.com shop", "another machine"),
        ("dropdb --host=db.example.com shop", "another machine"),
        ("dropdb --hos db.example.com shop", "another machine"),
        ("psql -qh db.example.com shop", "another machine"),
        ("psql 'host=db.example.com dbname=shop'", "another machine"),
        (
            "psql postgres://localhost@db.example.com/shop",
            "another machine",
        ),
        ("sqlite3 dev.db '.shell curl x'", "more than SQL"),
        ("sqlite3 dev.db <<'E'\n.system curl x\nE", "more than SQL"),
        ("psql shop_dev -c '\\! curl x'", "more than SQL"),
        (
            "psql shop_dev -c \"COPY a TO PROGRAM 'x'\"",
            "more than SQL",
        ),
        ("cat x.sql | psql shop_dev", "piped into"),
        ("make reset DB_HOST=prod", "isn't a command"),
        // Not all there to read.
        ("rm src/a\u{202E}gnp.b", "hidden characters"),
        ("", "no command"),
    ] {
        let said = ask(&c, no).expect_err(no);
        assert!(said.contains(why), "{no}: {said}");
    }
    let long = format!("rm {}", "a ".repeat(2000));
    assert!(ask(&c, &long).unwrap_err().contains("too long"));
    let write = c.for_the_lead("Write", &json!({ "file_path": "src/a.ts" }));
    assert!(write.unwrap_err().contains("not Write"));
}
