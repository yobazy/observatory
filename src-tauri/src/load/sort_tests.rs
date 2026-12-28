use super::heavy_cli::{covered, short_of_room, title, turns_for, wait_for_turn};
use super::shim::install_js_for;
use super::sort::{sort, At};
use super::turns::{growing, state, Kind, Look, Step, Ticket};
use super::{Memory, GB};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

struct Tmp(PathBuf);
impl Tmp {
    fn new(name: &str) -> Tmp {
        let d = std::env::temp_dir().join(format!("obs-sort-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        Tmp(d)
    }
    fn put(&self, file: &str, text: &str) {
        let path = self.0.join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    fn sort(&self, line: &str) -> Option<Kind> {
        self.sort_in("", line, false)
    }
    fn sort_in(&self, dir: &str, line: &str, terminal: bool) -> Option<Kind> {
        let dir = self.0.join(dir);
        sort(&words(line), &At { dir, terminal })
    }
}
impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn words(s: &str) -> Vec<String> {
    s.split_whitespace().map(String::from).collect()
}

const PACKAGE: &str = r#"{"scripts": {
  "dev": "cross-env PORT=3000 next dev",
  "build": "tsc && vite build",
  "lint": "eslint .",
  "test": "tsc && node tests/all.js",
  "test:one": "node --test tests/a.test.mjs",
  "unit": "vitest",
  "e2e": "vite preview & npx playwright test",
  "check": "npm run lint && npm run unit",
  "serve-built": "npm run build && vite preview",
  "around": "npm run around",
  "tauri": "tauri"
}}"#;

#[test]
fn test_runs_take_a_turn() {
    let t = Tmp::new("tests");
    t.put("package.json", PACKAGE);
    t.put("src/x", "");
    for line in [
        "npm test",
        "npm t",
        "/usr/bin/npm run unit",
        "npm run check",
        "npm run e2e",
        "pnpm test",
        "pnpm unit",
        "yarn test",
        "yarn run unit",
        "yarn vitest run",
        "bun test",
        "bun run test",
        "npx vitest run a.test.ts",
        "npx --yes vitest@4 run",
        "npx jest",
        "npx playwright test",
        "npx @playwright/test test",
        "pnpm exec playwright test",
        "bunx jest",
        "vitest",
        "node --test",
        "node --experimental-strip-types --test tests/*.test.mjs",
        "node --test a.test.mjs b.test.mjs",
        "node node_modules/vitest/vitest.mjs run",
        "node /x/node_modules/.bin/jest",
        // In a package whose scripts aren't read.
        "npm run test -w web",
        "pnpm --filter web test",
        "yarn workspace web test",
        "npx turbo run test",
    ] {
        assert_eq!(t.sort(line), Some(Kind::Test), "{line}");
    }
    assert_eq!(t.sort_in("src", "npm test", false), Some(Kind::Test));
    assert_eq!(t.sort("npm --prefix src test"), Some(Kind::Test));
}

#[test]
fn servers_and_browsers_only_wait_to_start() {
    let t = Tmp::new("servers");
    t.put("package.json", PACKAGE);
    t.put("shot.mjs", "import { chromium } from 'playwright';\n");
    t.put("shot.cjs", "const p = require('/opt/x/puppeteer');\n");
    for line in [
        "npm run dev",
        "npm run serve-built",
        "npm run tauri dev",
        "yarn dev",
        "bun run dev",
        "npx vite",
        "npx vite --port 1430",
        "npx next dev",
        "npx astro preview",
        "npx expo start",
        "node_modules/.bin/vite preview",
        "pnpm --filter web dev",
        // They stay up, watching.
        "npm run unit -- --watch",
        "npx vitest --ui",
        "npx jest --watchAll",
        "npx playwright test --ui",
        "node --test --watch",
        "npx playwright screenshot http://localhost a.png",
        "google-chrome --headless http://localhost",
        "node shot.mjs out.png",
        "node --import ./x.mjs shot.cjs",
        "npx tsx shot.mjs",
        "node --test shot.mjs",
    ] {
        assert_eq!(t.sort(line), Some(Kind::Start), "{line}");
    }
    let code = "const { chromium } = await import('playwright')".to_string();
    let command = ["node".into(), "-e".into(), code];
    let at = At {
        dir: t.0.clone(),
        terminal: false,
    };
    assert_eq!(sort(&command, &at), Some(Kind::Start));
    assert_eq!(title(&command), "node");
    // With someone at the keys, vitest watches.
    assert_eq!(t.sort_in("", "npx vitest", true), Some(Kind::Start));
    assert_eq!(t.sort_in("", "npx vitest run", true), Some(Kind::Test));
}

#[test]
fn quick_commands_arent_held() {
    let t = Tmp::new("quick");
    t.put("package.json", PACKAGE);
    t.put("plain.mjs", "// the playwright tests are elsewhere\n");
    t.put(
        "new/package.json",
        r#"{"scripts":{"test":"echo \"Error: no test specified\" && exit 1"}}"#,
    );
    for line in [
        "npm",
        "npm --version",
        "npm install",
        "npm ci",
        "npm i vitest",
        "npm run",
        "npm run lint",
        "npm run build",
        "npm run missing",
        "npm run around",
        "npm run test:one",
        "npm test -- --help",
        "pnpm install",
        "pnpm add jest",
        "pnpm lint",
        "yarn",
        "yarn add vite",
        "bun install",
        "npx tsc --noEmit",
        "npx vitest --version",
        "npx vitest list",
        "npx playwright install chromium",
        "npx playwright test --list",
        "npx vite build",
        "npx next build",
        "npx expo export",
        "node",
        "node -v",
        "node plain.mjs",
        "node missing.mjs",
        "node --test tests/a.test.mjs",
        "node node_modules/.bin/eslint .",
        "google-chrome --version",
    ] {
        assert_eq!(t.sort(line), None, "{line}");
    }
    assert_eq!(t.sort_in("new", "npm test", false), None);
}

fn ticket(dir: &Path, kind: Kind, since: u64) -> Ticket {
    let step = Step {
        pid: 1,
        what: "x".into(),
        place: "shop".into(),
        since,
    };
    Ticket::take(dir, kind, step).unwrap()
}

fn mem(available: u64) -> Memory {
    Memory {
        total: 31 * GB,
        available,
        swap_total: 0,
        swap_free: 0,
    }
}

#[test]
fn a_server_takes_no_turn_and_the_next_one_waits_for_what_it_will_use() {
    let tmp = Tmp::new("server");
    let d = &tmp.0;
    let (first, second) = (ticket(d, Kind::Start, 1), ticket(d, Kind::Start, 2));
    // Behind another, it says what's short all the same.
    let low = |_| Some("memory is low".to_string());
    assert!(matches!(second.look(1, low).unwrap(), Look::Short(_)));
    assert!(matches!(
        second.look(1, |_| None).unwrap(),
        Look::Taken { ahead: 1, .. }
    ));
    let server = first.look(1, |_| None).unwrap();
    assert!(matches!(server, Look::Yours(_)));
    drop(first);
    // While it's still held, a build, a test run and a server all go.
    assert!(state(d).running.is_empty());
    let now = super::turns::now_ms();
    assert_eq!(growing(d, now), (0, 1));
    assert_eq!(growing(d, now + 61_000), (0, 0));
    assert!(matches!(second.look(1, |_| None), Ok(Look::Yours(_))));
    assert_eq!(growing(d, now), (0, 2));
    for kind in [Kind::Build, Kind::Test] {
        let t = ticket(d, kind, 3);
        let turn = t.look(1, |_| None).unwrap();
        assert!(matches!(turn, Look::Yours(_)), "{kind:?}");
        assert_eq!(growing(d, now).0, 1);
    }
    drop(server);
}

#[test]
fn a_server_gives_up_when_memory_stays_low_and_says_so() {
    let tmp = Tmp::new("low");
    let t = ticket(&tmp.0, Kind::Start, 1);
    let mut said = Vec::new();
    let got = wait_for_turn(
        &t,
        Duration::from_millis(400),
        "pc",
        1,
        |_, _| short_of_room(Some(&mem(2 * GB)), (0, 0), "pc"),
        |l| said.push(l.to_string()),
    );
    let why = "waiting: memory is low on pc (2 GB of 31 GB free)";
    assert_eq!(got.unwrap().unwrap_err(), why);
    assert_eq!(said, [why]);
    assert_eq!(growing(&tmp.0, super::turns::now_ms()), (0, 0));
}

#[test]
fn room_counts_what_is_still_growing() {
    let short = |free, growing| short_of_room(Some(&mem(free)), growing, "pc").is_some();
    // The floor is 3.1 GB here.
    assert!(short(3 * GB, (0, 0)));
    assert!(!short(4 * GB, (0, 0)));
    assert!(short(5 * GB, (1, 0)));
    assert!(!short(6 * GB, (1, 0)));
    assert!(short(5 * GB, (0, 2)));
    // However many just started, a quarter more is enough.
    assert!(!short(11 * GB, (2, 50)));
    assert_eq!(short_of_room(None, (0, 0), "pc"), None);
    let big = mem(GB);
    assert_eq!(turns_for(Kind::Test, Some(&big), true), 2);
    let small = Memory {
        total: 16 * GB,
        ..big
    };
    assert_eq!(turns_for(Kind::Test, Some(&small), true), 1);
}

#[test]
fn a_test_run_and_what_it_starts_never_wait_for_each_other() {
    let waits = |inner: Kind, outer: &str| !covered(Some(outer), inner);
    // Its cargo takes a build's turn, which nobody holds while waiting for a
    // test run's.
    assert!(waits(Kind::Build, "test"));
    assert!(waits(Kind::App, "test"));
    for outer in ["build", "app", "test", "start,test", "app,build"] {
        assert!(!waits(Kind::Test, outer), "{outer}");
        assert!(!waits(Kind::Start, outer), "{outer}");
    }
    // A server holds nothing, so what it runs still takes its turn.
    assert!(waits(Kind::Build, "start") && waits(Kind::Test, "start"));
    assert!(!waits(Kind::Start, "start"));
    assert!(!waits(Kind::Start, "off") && !waits(Kind::Test, "off"));
}

/// The names on a thread's PATH, with stand-ins for the app and the real ones.
#[test]
fn a_threads_npm_asks_and_everything_else_goes_by() {
    let tmp = Tmp::new("shim");
    let t = &tmp.0;
    let (bin, real, other) = (t.join("my bin"), t.join("real"), t.join("other"));
    let app = t.join("app");
    let put = |path: PathBuf, text: &str| crate::spawn_on::put_script(&path, text).unwrap();
    put(
        app.clone(),
        "#!/bin/sh\n# observatory heavy --as-needed\necho \"app $*\"\n",
    );
    for name in ["npm", "node"] {
        put(
            real.join(name),
            "#!/bin/sh\necho \"${0##*/} $*\"\ncommand -v cargo\nexit 7\n",
        );
    }
    put(bin.join("cargo"), "#!/bin/sh\n");
    let dirs = [other.clone(), real.clone(), bin.clone()];
    install_js_for(&bin, &app, &dirs).unwrap();
    // A second Observatory's folder, first on PATH.
    install_js_for(&other, &app, &dirs).unwrap();
    assert!(!bin.join("vitest").exists() && !bin.join("yarn").exists());

    let run = |name: &str, args: &[&str], heavy: &str| {
        let path = [&other, &bin, &real].map(|d| d.display().to_string());
        // A script just written is "busy" while another test starts a process.
        for _ in 0..100 {
            let out = Command::new(bin.join(name))
                .args(args)
                .env("PATH", format!("{}:/usr/bin:/bin", path.join(":")))
                .env("OBSERVATORY_SERVE_DIR", t)
                .env("OBSERVATORY_HEAVY", heavy)
                .current_dir(t)
                .output();
            if let Ok(o) = out {
                let code = o.status.code().unwrap();
                if code != 126 && code != 2 {
                    return (code, String::from_utf8(o.stdout).unwrap());
                }
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("{name} never ran");
    };
    let asked = |name: &str, args: &str| {
        let real = real.join(name).display().to_string();
        (0, format!("app heavy --as-needed -- {real} {args}\n"))
    };
    // The real one, its exit code, and the thread's cargo still to be found.
    let went = |said: &str| (7, format!("{said}\n{}\n", bin.join("cargo").display()));

    assert_eq!(run("npm", &["test"], ""), asked("npm", "test"));
    assert_eq!(run("npm", &["test"], "start"), asked("npm", "test"));
    for has in ["off", "test", "test,build", "app"] {
        assert_eq!(run("npm", &["test"], has), went("npm test"), "{has}");
    }
    tmp.put("shot.mjs", "import 'playwright'");
    tmp.put("plain.mjs", "");
    for args in [
        "--test a b",
        "shot.mjs x",
        "--import y shot.mjs",
        "/x/node_modules/.bin/vitest run",
        "/x/node_modules/vite/bin/vite.js",
        "-e import('playwright')",
    ] {
        let list: Vec<&str> = args.split(' ').collect();
        assert_eq!(run("node", &list, ""), asked("node", args));
    }
    for args in ["plain.mjs --test", "-e 1", "/x/node_modules/.bin/eslint ."] {
        let list: Vec<&str> = args.split(' ').collect();
        assert_eq!(run("node", &list, ""), went(&format!("node {args}")));
    }

    // An app too old to ask: it runs.
    put(app.clone(), "#!/bin/sh\n# observatory heavy\n");
    assert_eq!(run("npm", &["test"], ""), went("npm test"));
    // One that's gone from the machine leaves no name behind; its own stay.
    std::fs::remove_file(real.join("npm")).unwrap();
    install_js_for(&bin, &app, &dirs).unwrap();
    assert!(!bin.join("npm").exists() && bin.join("node").exists());
    assert!(bin.join("cargo").is_file());
}
