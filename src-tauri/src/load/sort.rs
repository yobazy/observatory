//! What a thread's JavaScript command is, for the stand-ins on its PATH
//! (js-shim.sh): a test run, which takes a turn; a dev server or a browser,
//! which waits for memory to start; or neither, which runs straight away.
//! It goes by the words, by the project's own scripts for `npm run dev` and
//! the like, and for `node shot.mjs` by whether the file opens a browser.
//! What it can't tell isn't held.

use super::turns::Kind;
use serde_json::Value;
use std::path::{Path, PathBuf};

pub const RUNNERS: [&str; 8] = ["node", "npm", "npx", "pnpm", "pnpx", "yarn", "bun", "bunx"];
pub const BROWSERS: [&str; 8] = [
    "google-chrome",
    "google-chrome-stable",
    "chrome",
    "chromium",
    "chromium-browser",
    "firefox",
    "microsoft-edge",
    "brave-browser",
];
/// Programs a project installs that test, serve or open a browser.
pub const TOOLS: [&str; 24] = [
    "vitest",
    "jest",
    "playwright",
    "mocha",
    "ava",
    "cypress",
    "karma",
    "react-scripts",
    "vite",
    "next",
    "astro",
    "nuxt",
    "nuxi",
    "remix",
    "react-router",
    "gatsby",
    "webpack",
    "webpack-dev-server",
    "storybook",
    "expo",
    "ng",
    "wrangler",
    "tauri",
    "docusaurus",
];
/// They run another command, found somewhere in the words after them.
const WRAPPERS: [&str; 16] = [
    "cross-env",
    "env",
    "time",
    "timeout",
    "nice",
    "exec",
    "xvfb-run",
    "c8",
    "nyc",
    "dotenv",
    "dotenvx",
    "concurrently",
    "start-server-and-test",
    "turbo",
    "nx",
    "lerna",
];
/// A script that runs a script that runs a script: far enough.
const DEEP: usize = 6;

/// Where a command runs: its folder, and whether someone is typing to it.
#[derive(Clone)]
pub struct At {
    pub dir: PathBuf,
    pub terminal: bool,
}

pub fn sort(command: &[String], at: &At) -> Option<Kind> {
    let words: Vec<&str> = command.iter().map(String::as_str).collect();
    program(&words, at, 0)
}

fn base(word: &str) -> &str {
    word.rsplit('/').next().unwrap_or(word)
}

/// `vitest` of `vitest@4`; a scope's own @ stays.
fn unversioned(word: &str) -> &str {
    match word.rfind('@') {
        Some(at) if at > 0 => &word[..at],
        _ => word,
    }
}

fn has(args: &[&str], any: &[&str]) -> bool {
    args.iter().any(|a| any.contains(a))
}

/// Only asks something, and is over at once.
fn asks(args: &[&str]) -> bool {
    has(args, &["--help", "--version"])
        || args.first().is_some_and(|a| ["-h", "-v", "-V"].contains(a))
}

/// The first word that isn't an option or the value of one in `valued`.
fn first_word(args: &[&str], valued: &[&str]) -> Option<usize> {
    let mut i = 0;
    while let Some(a) = args.get(i) {
        if !a.starts_with('-') {
            return Some(i);
        }
        i += if valued.contains(a) { 2 } else { 1 };
    }
    None
}

fn program(words: &[&str], at: &At, deep: usize) -> Option<Kind> {
    let (first, args) = words.split_first()?;
    if deep > DEEP || asks(args) {
        return None;
    }
    match unversioned(base(first)) {
        "node" | "tsx" | "ts-node" => node(args, at, deep),
        name @ ("npm" | "pnpm" | "yarn" | "bun") => manager(name, args, at, deep),
        "npx" | "pnpx" | "bunx" => package(args, at, deep),
        // `npx playwright-core`, `npx @playwright/test`.
        _ if ["playwright-core", "@playwright/test"].contains(&unversioned(first)) => {
            tool("playwright", args, at)
        }
        name if BROWSERS.contains(&name) => Some(Kind::Start),
        name if WRAPPERS.contains(&name) => (0..args.len())
            .find_map(|i| program(&args[i..], at, deep + 1))
            .or_else(|| {
                let runs = ["turbo", "nx", "lerna"].contains(&name);
                args.iter().filter(|_| runs).find_map(|a| by_name(a))
            }),
        name => tool(name, args, at),
    }
}

fn tool(name: &str, args: &[&str], at: &At) -> Option<Kind> {
    let sub = args.iter().copied().find(|a| !a.starts_with('-'));
    let starts = |subs: &[&str]| {
        sub.is_some_and(|s| subs.contains(&s))
            .then_some(Kind::Start)
    };
    match name {
        "vitest" => {
            if sub.is_some_and(|s| ["list", "init"].contains(&s)) {
                return None;
            }
            // With someone at the keys it watches unless told to run once.
            let once = ["run", "bench", "related", "--run", "--watch=false"];
            let once = has(args, &once);
            let stays = starts(&["watch", "dev"]).is_some()
                || has(args, &["--watch", "-w", "--ui"])
                || (at.terminal && !once);
            Some(if stays { Kind::Start } else { Kind::Test })
        }
        "jest" => {
            let only_says = ["--init", "--listTests", "--showConfig", "--clearCache"];
            if has(args, &only_says) {
                return None;
            }
            let stays = has(args, &["--watch", "--watchAll"]);
            Some(if stays { Kind::Start } else { Kind::Test })
        }
        "playwright" => match sub? {
            "test" if has(args, &["--list"]) => None,
            "test" if has(args, &["--ui"]) || args.iter().any(|a| a.starts_with("--ui-")) => {
                Some(Kind::Start)
            }
            "test" => Some(Kind::Test),
            _ => starts(&[
                "open",
                "codegen",
                "cr",
                "ff",
                "wk",
                "screenshot",
                "pdf",
                "show-trace",
                "run-server",
                "launch-server",
            ]),
        },
        "mocha" | "ava" => Some(if has(args, &["--watch", "-w"]) {
            Kind::Start
        } else {
            Kind::Test
        }),
        "cypress" | "karma" | "react-scripts" | "ng" => match (name, sub?) {
            ("karma", "start") if has(args, &["--single-run"]) => Some(Kind::Test),
            ("cypress", "run") | ("react-scripts" | "ng", "test") => Some(Kind::Test),
            _ => starts(&["open", "start", "serve"]),
        },
        // Vite's word can also be the folder to serve.
        "vite" => (!has(args, &["build", "optimize"])).then_some(Kind::Start),
        "next" => match sub {
            None => Some(Kind::Start),
            _ => starts(&["dev", "start"]),
        },
        "webpack-dev-server" => Some(Kind::Start),
        "remix" => starts(&["dev", "vite:dev"]),
        _ if TOOLS.contains(&name) => starts(&["dev", "develop", "start", "serve", "preview"]),
        _ => None,
    }
}

const NODE_VALUED: [&str; 8] = [
    "-r",
    "--require",
    "--import",
    "--loader",
    "--experimental-loader",
    "-C",
    "--conditions",
    "--test-name-pattern",
];

fn node(args: &[&str], at: &At, deep: usize) -> Option<Kind> {
    let file = first_word(args, &NODE_VALUED);
    let own = &args[..file.unwrap_or(args.len())];
    let named: Vec<&str> = file.map_or_else(Vec::new, |i| {
        let words = args[i..].iter().copied();
        words.filter(|a| !a.starts_with('-')).collect()
    });
    let testing = has(own, &["--test"]);
    if testing && has(own, &["--watch"]) {
        return Some(Kind::Start);
    }
    // One file is quick, unless it opens a browser.
    if testing && (named.len() != 1 || named[0].contains('*')) {
        return Some(Kind::Test);
    }
    if has(own, &["-e", "--eval", "-p", "--print"]) || own.iter().any(|a| a.starts_with("--eval="))
    {
        return args
            .iter()
            .any(|a| opens_a_browser(a))
            .then_some(Kind::Start);
    }
    let i = file?;
    // `node node_modules/vitest/vitest.mjs`, and what `node_modules/.bin/vite` runs.
    if let Some((_, inside)) = args[i].rsplit_once("node_modules/") {
        let mut parts = inside.split('/');
        let name = parts.next().filter(|p| *p != ".bin").or(parts.next())?;
        let mut words = vec![name];
        words.extend(&args[i + 1..]);
        return program(&words, at, deep + 1);
    }
    let path = at.dir.join(args[i]);
    // Past this it's a bundle, not something written to take a picture.
    let small = std::fs::metadata(&path).is_ok_and(|m| m.is_file() && m.len() < 1 << 20);
    let text = small.then(|| std::fs::read(&path).ok()).flatten()?;
    opens_a_browser(&String::from_utf8_lossy(&text)).then_some(Kind::Start)
}

/// Whether code loads Playwright or Puppeteer, by any path.
fn opens_a_browser(code: &str) -> bool {
    code.split(['\n', ';']).any(|line| {
        ["playwright", "puppeteer"].iter().any(|lib| {
            line.find(lib).is_some_and(|i| {
                ["import", "require", "from"]
                    .iter()
                    .any(|w| line[..i].contains(w))
            })
        })
    })
}

/// `npx [options] <program> …`, and what `pnpm exec` and the like run.
fn package(args: &[&str], at: &At, deep: usize) -> Option<Kind> {
    if let Some(i) = args.iter().position(|a| ["-c", "--call"].contains(a)) {
        return line(args.get(i + 1)?, at, deep + 1);
    }
    let i = first_word(args, &["-p", "--package", "-w", "--workspace"])?;
    program(&args[i..], at, deep + 1)
}

fn manager(name: &str, args: &[&str], at: &At, deep: usize) -> Option<Kind> {
    let moves = ["--prefix", "-C", "--dir", "--cwd"];
    let elsewhere = ["-w", "--workspace", "--filter", "-F"];
    let mut valued = [&moves[..], &elsewhere[..], &["--loglevel"]].concat();
    if name == "pnpm" {
        // There it's a flag: the workspace's root.
        valued.retain(|v| *v != "-w");
    }
    let i = first_word(args, &valued)?;
    let mut at = at.clone();
    for (k, a) in args[..i].iter().enumerate() {
        if moves.contains(a) {
            at.dir.push(args[k + 1]);
        } else if let Some((_, d)) = a.split_once('=').filter(|(o, _)| moves.contains(o)) {
            at.dir.push(d);
        }
    }
    let rest = &args[i + 1..];
    // In another package, whose scripts aren't read: their names say.
    let other = args.iter().take_while(|a| **a != "--").any(|a| {
        elsewhere.contains(a) && valued.contains(a)
            || ["-r", "--recursive", "--workspaces", "-ws"].contains(a)
            || a.starts_with("--filter=")
            || a.starts_with("--workspace=")
    });
    let run = |script: &str, extra: &[&str]| {
        if other {
            by_name(script)
        } else {
            script_kind(script, extra, &at, deep)
        }
    };
    match (name, args[i]) {
        ("bun", "test") => Some(if has(rest, &["--watch"]) {
            Kind::Start
        } else {
            Kind::Test
        }),
        (_, "test" | "t" | "tst") => run("test", rest),
        (_, "start") => run("start", rest),
        (_, "run" | "run-script") => {
            let i = first_word(rest, &valued)?;
            run(rest[i], &rest[i + 1..])
        }
        (_, "exec" | "x" | "dlx") => package(rest, &at, deep),
        ("yarn", "workspace") => rest.iter().skip(1).find_map(|a| by_name(a)),
        ("yarn", "workspaces") => {
            let i = rest.iter().position(|a| *a == "run")?;
            by_name(rest.get(i + 1)?)
        }
        ("npm", _) => None,
        // The others also take a script's name, or a program's, by itself.
        ("bun", word) if word.contains('.') => node(&args[i..], &at, deep),
        (_, word) if other => by_name(word),
        (_, word) if script(word, &at.dir).is_some() => script_kind(word, rest, &at, deep),
        _ => program(&args[i..], &at, deep + 1),
    }
}

/// What a script called this most likely does.
fn by_name(script: &str) -> Option<Kind> {
    match script.split(':').next()? {
        "test" | "tests" | "e2e" => Some(Kind::Test),
        "dev" | "start" | "serve" | "preview" => Some(Kind::Start),
        _ => None,
    }
}

/// The text of a script in the nearest package.json.
fn script(name: &str, dir: &Path) -> Option<String> {
    let text = dir
        .ancestors()
        .find_map(|d| std::fs::read(d.join("package.json")).ok())?;
    let package: Value = serde_json::from_slice(&text).ok()?;
    Some(package.get("scripts")?.get(name)?.as_str()?.to_string())
}

fn script_kind(name: &str, extra: &[&str], at: &At, deep: usize) -> Option<Kind> {
    if asks(extra) {
        return None;
    }
    let text = script(name, &at.dir)?;
    let extra: Vec<&str> = extra.iter().copied().filter(|a| *a != "--").collect();
    // Package.json's `test` is the whole suite, whatever runs it. `npm init`
    // leaves one that only echoes.
    let whole = name == "test" && extra.is_empty() && !text.trim_start().starts_with("echo ");
    line(&format!("{text} {}", extra.join(" ")), at, deep + 1)
        .or(whole.then_some(Kind::Test))
        .filter(|_| deep <= DEEP)
}

/// A line of shell. What it ends on is what it goes on running; before that,
/// a server it starts for its tests ends with them.
fn line(text: &str, at: &At, deep: usize) -> Option<Kind> {
    let spaced = text.replace(['"', '\'', '(', ')', '\\'], " ");
    let kinds: Vec<Option<Kind>> = spaced
        .split(['&', '|', ';', '\n'])
        .map(|part| part.split_whitespace().collect::<Vec<_>>())
        .filter(|words| !words.is_empty())
        .map(|words| {
            let set = |w: &&&str| w.contains('=') && !w.starts_with('-');
            let vars = words.iter().take_while(set).count();
            program(&words[vars..], at, deep)
        })
        .collect();
    let any = |kind| kinds.contains(&Some(kind)).then_some(kind);
    (*kinds.last()?)
        .or_else(|| any(Kind::Test))
        .or_else(|| any(Kind::Start))
}
