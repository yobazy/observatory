#!/usr/bin/env node
// Max-lines ratchet: no source file grows past LIMIT lines, except the ones
// already past it, listed in scripts/max-lines-baseline.txt with their size
// then. Those may not grow, and the list only shrinks: a listed file that
// got smaller has to be lowered in the list (`--update` does that, and drops
// files back under the limit), so the room it freed can't be taken back
// without anyone noticing. Nothing is ever added by `--update`.
//
//   node scripts/max-lines.mjs           check (npm run check:lines; npm test runs it too)
//   node scripts/max-lines.mjs --update  lower the baseline to what the files are now
//
// The idea follows Orca's max-lines ratchet (MIT, Copyright (c) 2026 Lovecast
// Inc.): config/scripts/static-analysis/ratchets/.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const LIMIT = 600;
/** Test files say more, so they get more room. */
export const TEST_LIMIT = 1000;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const BASELINE = join(ROOT, "scripts/max-lines-baseline.txt");

/** The files the ratchet covers: source, Rust, scripts and tests, not the
 *  vendored pet or the stylesheet. */
export function covered(path) {
  if (path.startsWith("src/vendor/")) return false;
  return /^(src|src-tauri\/src|scripts|tests)\/.*\.(ts|tsx|rs|mjs|js)$/.test(path) && !path.startsWith("tests/fixtures/");
}

export const limitFor = (path) => (path.startsWith("tests/") ? TEST_LIMIT : LIMIT);

/** `path<TAB>lines` lines, `#` comments, into a map. */
export function parseBaseline(text) {
  const out = new Map();
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const [path, n] = t.split(/\t+|\s{2,}/);
    if (path && Number.isInteger(Number(n))) out.set(path, Number(n));
  }
  return out;
}

export function formatBaseline(map) {
  const rows = [...map].sort(([a], [b]) => a.localeCompare(b)).map(([p, n]) => `${p}\t${n}`);
  return [
    `# Files over the line limit (${LIMIT}; tests ${TEST_LIMIT}) when the ratchet started, with their size.`,
    "# They may not grow. When one shrinks, lower it here (node scripts/max-lines.mjs --update).",
    "# Never add a file: split it instead.",
    ...rows,
    "",
  ].join("\n");
}

/** What breaks the ratchet: a file over its limit that isn't listed, a
 *  listed file that grew, and listed entries that are stale (smaller now,
 *  back under the limit, or gone). */
export function check(counts, baseline) {
  const problems = [];
  for (const [path, n] of counts) {
    const allowed = baseline.get(path);
    if (allowed === undefined) {
      if (n > limitFor(path)) problems.push(`${path} has ${n} lines, over the limit of ${limitFor(path)}: split it`);
    } else if (n > allowed) {
      problems.push(`${path} grew to ${n} lines; the baseline allows ${allowed}: make it smaller`);
    }
  }
  for (const [path, allowed] of baseline) {
    const n = counts.get(path);
    if (n === undefined) problems.push(`${path} is in the baseline but gone: run --update`);
    else if (n <= limitFor(path)) problems.push(`${path} is back under the limit (${n}): run --update to drop it`);
    else if (n < allowed) problems.push(`${path} shrank to ${n} lines (baseline ${allowed}): run --update to lock that in`);
  }
  return problems;
}

/** The baseline lowered to the files as they are: never raised, never added to. */
export function lowered(counts, baseline) {
  const out = new Map();
  for (const [path, allowed] of baseline) {
    const n = counts.get(path);
    if (n !== undefined && n > limitFor(path)) out.set(path, Math.min(n, allowed));
  }
  return out;
}

export function countLines(text) {
  if (!text) return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/** Every covered tracked file and its line count. */
export function readCounts(root = ROOT) {
  const files = execFileSync("git", ["-C", root, "ls-files"], { encoding: "utf8" }).split("\n").filter(covered);
  const counts = new Map();
  for (const f of files) {
    try {
      counts.set(f, countLines(readFileSync(join(root, f), "utf8")));
    } catch {
      // Deleted in the working tree but still tracked: not a file to count.
    }
  }
  return counts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const counts = readCounts();
  const baseline = parseBaseline(readFileSync(BASELINE, "utf8"));
  if (process.argv.includes("--update")) {
    writeFileSync(BASELINE, formatBaseline(lowered(counts, baseline)));
    console.log("Baseline lowered to the files as they are.");
  }
  const problems = check(counts, process.argv.includes("--update") ? lowered(counts, baseline) : baseline);
  for (const p of problems) console.error(p);
  if (problems.length) process.exit(1);
  console.log(`max-lines: ${counts.size} files within their limits.`);
}
