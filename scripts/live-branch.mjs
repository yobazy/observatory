#!/usr/bin/env node
// The `live` branch: main plus every open PR that's ready to be used, so
// Observatory Live (scripts/dev-app.sh live) never waits for a review. main
// stays the reviewed one: each PR still merges into it by itself, nothing
// merges from live, and releases are cut from main.
//
//   node scripts/live-branch.mjs           look, and push `live` when something changed
//   node scripts/live-branch.mjs --dry-run say what it would hold, and push nothing
//
// It runs on pc every minute (live-branch.timer; docs/DEVELOPING.md). A PR is
// in unless reasonOut() says why not. They're merged onto main oldest first;
// one that clashes, or that breaks the build or the tests, is left out. The
// commit's message lists what's in and what isn't, which the Mac shows.
//
// It shares pc with everything else there: its tests take a turn like a
// thread's, it builds at most every 15 minutes, and a check that failed while
// pc was short of memory says nothing about a PR: it tries again later.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const REPO = process.env.LIVE_REPO ?? "yobazy/observatory";
const AUTHOR = REPO.split("/")[0];
const DIR = process.env.LIVE_DIR ?? "/data/services/live-branch";

// ---- what may be in it ----

/** Files whose bugs could hurt real threads or files: what a thread may do,
 *  what gets deleted or stopped, and who is let in. A PR touching one waits
 *  for its review. */
const RISKY = [
  [/^src-tauri\/src\/(permission|scope_guard|run_free|trust|status_hooks|workspace_hooks)|^src\/nebula\/(permission|scopes|statusHooks|workspaceHooks)/, "what threads may do"],
  [/^src-tauri\/src\/(cleanup|relocate|load\/|health\/|spawn|daemon\.rs)|^src\/nebula\/(cleanup|autoclean|autoclose|worktrees|leadActions|leadWorktrees)/, "deleting or stopping things"],
  [/^src-tauri\/src\/(machine_pair|serve\/(auth|pairing|devices))|^src-tauri\/(capabilities|tauri.*\.json|build\.rs|Entitlements)/, "who is let in"],
];
/** The same, found in the lines a PR adds anywhere else in the app. */
const RISKY_LINE = /\bremove_dir_all\b|\blibc::kill\b|\bkillpg\b|\brmSync\b|reset --hard|--dangerously|"(?:Delete|Remove|Archive|Kill)[A-Z]\w+"/;
const APP = /^(src|src-tauri\/src)\//;
const TEST = /(^|\/)tests?(\/|\.rs$)|_tests?\.rs$/;

/** Why a PR isn't in `live`, in a few words, or null when it is.
 *  `pr`: as `gh pr list` gives it, with `failed` when its review of this head
 *  failed. `files`: what it changes. `added`: the lines it adds, by file. */
export function reasonOut(pr, files, added = {}) {
  const labels = pr.labels.map((l) => l.name);
  if (pr.isDraft) return "draft";
  if (pr.isCrossRepository || pr.author?.login !== AUTHOR) return "from someone else";
  if (pr.baseRefName !== "main") return `based on ${pr.baseRefName}`;
  if (labels.includes("not-live")) return "labelled not-live";
  if (pr.failed) return "failed its review";
  const checks = (pr.statusCheckRollup ?? []).map((c) => c.conclusion || c.state || "PENDING");
  if (checks.some((c) => ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "STARTUP_FAILURE"].includes(c))) return "its checks failed";
  if (!labels.includes("live-ok")) {
    for (const [re, what] of RISKY) if (files.some((f) => re.test(f) && !TEST.test(f))) return `waits for review: ${what}`;
    for (const [f, lines] of Object.entries(added)) if (APP.test(f) && !TEST.test(f) && lines.some((l) => RISKY_LINE.test(l))) return "waits for review: deleting or stopping things";
  }
  // pc can't build the Mac's Rust; GitHub's checks do. `check` is the one that
  // says every job this PR needed passed (ci.yml): it comes last, so the
  // others being green without it means there may be more to run.
  const gate = (pr.statusCheckRollup ?? []).some((c) => c.name === "check" && c.conclusion === "SUCCESS");
  const green = gate && checks.every((c) => ["SUCCESS", "SKIPPED", "NEUTRAL"].includes(c));
  if (files.some((f) => f.startsWith("src-tauri/")) && !green) return "waiting for its checks";
  return null;
}

/** Whether the newest verdict in our own review comments is a fail of the
 *  head as it is: one pushed since gets another chance. */
export function failedReview(comments, headAt) {
  const said = comments.filter((c) => c.author?.login === AUTHOR && /^VERDICT: (PASS|FAIL)\s*$/m.test(c.body)).at(-1);
  return !!said && /^VERDICT: FAIL\s*$/m.test(said.body) && Date.parse(said.createdAt) > Date.parse(headAt);
}

/** The commit's message: what's in on the first line, then what isn't. */
export function message(used, out) {
  const head = `main${used.map((p) => `${p === used[0] ? " + " : ", "}#${p.number}`).join("")}`;
  const left = out.map((o) => `#${o.number} (${o.why})`).join(", ");
  const list = used.map((p) => `- #${p.number} ${p.title}`).join("\n");
  return [head, left && `Left out: ${left}`, list].filter(Boolean).join("\n\n");
}

// ---- sharing the machine ----

/** How long after a build started the next may. */
export const EVERY = 15 * 60_000;
/** `observatory heavy` ended without running the command: no turn, or no memory. */
const GAVE_UP = 75;

/** Thrown when pc, not a PR, is why there's no answer. */
export class Busy extends Error {}

/** Whether pc is too short of memory for a failed test to mean anything.
 *  `pressure` and `meminfo`: those files of /proc. */
export function starved(pressure, meminfo) {
  const stalled = Number(/^some .*avg60=([\d.]+)/m.exec(pressure)?.[1] ?? 0);
  const kb = (name) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(meminfo)?.[1] ?? Infinity);
  return stalled >= 10 || kb("MemAvailable") < 3 * 1024 * 1024;
}

const read = (f) => {
  try {
    return readFileSync(f, "utf8");
  } catch {
    return "";
  }
};
const starvedNow = () => starved(read("/proc/pressure/memory"), read("/proc/meminfo"));

/** What a finished command says: true, false, or Busy when it was cut off,
 *  never got to run, or failed while pc was short. */
export function verdict(r, short) {
  if (r.status === 0) return true;
  if (r.status === GAVE_UP || r.status === null || short) throw new Busy(r.status === GAVE_UP ? "no turn came up" : r.status === null ? "it was cut off" : "pc is short of memory");
  return false;
}

/** A run that was killed leaves git's lock behind, and every later one would
 *  fail on it. No git step here takes minutes, so an old one is no one's. */
export function clearLock(clone, now = Date.now()) {
  const lock = path.join(clone, ".git", "index.lock");
  if (!existsSync(lock) || now - statSync(lock).mtimeMs < 10 * 60_000) return false;
  rmSync(lock);
  return true;
}

// ---- putting it together ----

const run = (cwd, cmd, args) => execFileSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Merge `prs` onto `base` in `clone`, oldest first. Leaves out those that
 *  clash, and, when the whole doesn't pass `check`, those it breaks on. The
 *  clone is left on the result. */
export function assemble(clone, base, prs, check) {
  const git = (...a) => run(clone, "git", a);
  const merge = (p) => {
    const r = spawnSync("git", ["merge", "-q", "--no-ff", "-m", `#${p.number}`, p.headRefOid], { cwd: clone, encoding: "utf8" });
    if (r.status !== 0) spawnSync("git", ["merge", "--abort"], { cwd: clone });
    return r.status === 0;
  };
  const out = [];
  const start = () => git("checkout", "-q", "--force", "--detach", base);
  start();
  const merged = prs.filter((p) => merge(p) || (out.push({ number: p.number, why: "clashes with main or another PR" }), false));
  if (!merged.length || check()) return { used: merged, out };
  // Something in there breaks it: again, one at a time, keeping what passes.
  start();
  const used = [];
  for (const p of merged) {
    const before = git("rev-parse", "HEAD");
    if (merge(p) && check()) used.push(p);
    else {
      git("checkout", "-q", "--force", "--detach", before);
      out.push({ number: p.number, why: "breaks the build or the tests" });
    }
  }
  return { used, out };
}

const log = (s) => console.log(`${new Date().toISOString()} ${s}`);

/** Whether what's checked out builds and passes: the interface and its tests
 *  always, the Rust when it isn't main's. The same files that passed before
 *  pass: a draft opened elsewhere is no reason to test them again. */
function passes(clone) {
  const tree = run(clone, "git", ["rev-parse", "HEAD^{tree}"]);
  const known = path.join(DIR, "passed");
  const passed = read(known).split("\n").filter(Boolean);
  if (passed.includes(tree)) return true;
  if (!builds(clone)) return false;
  writeFileSync(known, [...passed, tree].slice(-50).join("\n"));
  return true;
}

function builds(clone) {
  if (starvedNow()) throw new Busy("pc is short of memory");
  const sh = (cwd, cmd, args, env = {}) => {
    const r = spawnSync(cmd, args, { cwd, encoding: "utf8", env: { ...process.env, ...env }, timeout: 20 * 60_000, maxBuffer: 1 << 28 });
    if (r.status !== 0) log(`${cmd} ${args.join(" ")} failed:\n${`${r.stdout}\n${r.stderr}`.trim().split("\n").slice(-25).join("\n")}`);
    return verdict(r, starvedNow());
  };
  const lock = run(clone, "git", ["rev-parse", "HEAD:package-lock.json"]);
  const had = path.join(DIR, "deps");
  if (!existsSync(path.join(clone, "node_modules")) || !existsSync(had) || readFileSync(had, "utf8") !== lock) {
    if (!sh(clone, "npm", ["ci", "--no-audit", "--no-fund"])) return false;
    writeFileSync(had, lock);
  }
  if (!sh(clone, "npm", ["run", "build"]) || !sh(clone, ...inTurn("npm", ["test"]))) return false;
  const rust = run(clone, "git", ["diff", "--name-only", "origin/main", "HEAD", "--", "src-tauri"]);
  return !rust || sh(path.join(clone, "src-tauri"), "cargo", ["check", "--locked"], { CARGO_TARGET_DIR: process.env.LIVE_CARGO_TARGET ?? path.join(DIR, "target") });
}

/** The command, waiting for a test turn where Observatory's server is
 *  installed. Its wait is shorter than the time a command gets. */
function inTurn(cmd, args) {
  const app = path.join(process.env.OBSERVATORY_SERVE_DIR ?? path.join(homedir(), ".local/share/observatory-serve"), "observatory");
  return existsSync(app) ? [app, ["heavy", "--kind", "test", "--wait", "8", "--", cmd, ...args]] : [cmd, args];
}

function main(dry) {
  const clone = path.join(DIR, "clone");
  mkdirSync(DIR, { recursive: true });
  if (!existsSync(clone)) run(DIR, "gh", ["repo", "clone", REPO, clone, "--", "-q"]);
  const git = (...a) => run(clone, "git", a);
  if (clearLock(clone)) log("cleared a lock a killed run left");
  git("fetch", "-q", "--prune", "origin");
  const fields = "number,title,isDraft,isCrossRepository,author,baseRefName,labels,headRefOid,statusCheckRollup,comments";
  const all = JSON.parse(run(clone, "gh", ["pr", "list", "-R", REPO, "--state", "open", "--limit", "50", "--json", fields])).sort((a, b) => a.number - b.number);

  const ready = [];
  const out = [];
  for (const pr of all) {
    // Never fetch a stranger's code here, not even to look at.
    let files = [];
    let headAt = "";
    const added = {};
    if (!pr.isCrossRepository && pr.author?.login === AUTHOR && !pr.isDraft) {
      git("fetch", "-q", "origin", pr.headRefOid);
      headAt = git("log", "-1", "--format=%cI", pr.headRefOid);
      const range = `origin/main...${pr.headRefOid}`;
      files = git("diff", "--name-only", range).split("\n").filter(Boolean);
      let at = "";
      for (const l of git("diff", "-U0", range).split("\n")) {
        if (l.startsWith("+++ ")) at = l.replace(/^\+\+\+ (b\/)?/, "");
        else if (l.startsWith("+")) (added[at] ??= []).push(l.slice(1));
      }
    }
    const why = reasonOut({ ...pr, failed: failedReview(pr.comments, headAt) }, files, added);
    if (why) out.push({ number: pr.number, why });
    else ready.push(pr);
  }

  const base = git("rev-parse", "origin/main");
  const key = JSON.stringify([base, ready.map((p) => [p.number, p.headRefOid]), out]);
  const last = path.join(DIR, "last");
  const live = spawnSync("git", ["rev-parse", "-q", "--verify", "origin/live"], { cwd: clone, encoding: "utf8" }).stdout.trim();
  if (!dry && live && existsSync(last) && readFileSync(last, "utf8") === key) return;
  const began = path.join(DIR, "began");
  if (!dry && Date.now() - Number(read(began)) < EVERY) return;
  if (!dry) writeFileSync(began, String(Date.now()));

  let built;
  try {
    built = assemble(clone, base, ready, () => passes(clone));
  } catch (e) {
    if (!(e instanceof Busy)) throw e;
    return log(`left as it was, ${e.message}; the next try is in 15 minutes`);
  }
  const text = message(built.used, [...out, ...built.out].sort((a, b) => a.number - b.number));
  if (dry) return console.log(text);
  // On top of the last one, so the branch only ever moves forward, and of
  // main, so it's plain which main it holds.
  const parents = [...new Set([live, base].filter(Boolean))].flatMap((p) => ["-p", p]);
  const commit = git("commit-tree", `${git("rev-parse", "HEAD^{tree}")}`, ...parents, "-m", text);
  git("push", "-q", "origin", `${commit}:refs/heads/live`);
  writeFileSync(last, key);
  log(`live is ${commit.slice(0, 7)}: ${text.split("\n\n").slice(0, 2).join(". ")}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.includes("--dry-run"));
