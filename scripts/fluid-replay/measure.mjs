// Compare just the interchangeable part of the replay. Both generators
// must produce the same events and expectations before the browser runs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const cwd = new URL("./", import.meta.url);
const history = join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"),
  "observatory", "fluid-replay-v1.jsonl");

// Reference implementation in the existing Node test process. Pending
// reads are an ordered queue from which any response can arrive next.
export function reference(started = 0, pending = [], visible = 0, events = []) {
  if (events.length === 6) return [events];
  const paths = [];
  if (started < 3) {
    const revision = started + 1;
    paths.push(...reference(revision, [...pending, revision], visible,
      [...events, { start: true, revision, visible }]));
  }
  for (const revision of pending) {
    const shown = revision === started ? revision : visible;
    paths.push(...reference(started, pending.filter(n => n !== revision), shown,
      [...events, { start: false, revision, visible: shown }]));
  }
  return paths;
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
}

export function report(rows) {
  const passed = rows.filter(r => r.passed);
  const counts = `${passed.length}/${rows.length} replays passed`;
  if (!passed.length) return counts;
  const ms = get => median(passed.map(get)).toFixed(2);
  const delta = median(passed.map(r => r.bloodMs - r.jsMs));
  return `${counts}. Median schedule generation: Blood CLI ${ms(r => r.bloodMs)} ms, ` +
    `in-process JS ${ms(r => r.jsMs)} ms (${Math.abs(delta).toFixed(2)} ms ${delta < 0 ? "saved" : "added"} by Blood). ` +
    `Blood tests ${ms(r => r.bloodTestMs)} ms. Browser replay ${ms(r => r.browserMs)} ms. Total ${ms(r => r.elapsedMs)} ms (medians).`;
}

function record(t, row) {
  try {
    mkdirSync(dirname(history), { recursive: true, mode: 0o700 });
    appendFileSync(history, JSON.stringify(row) + "\n", { mode: 0o600 });
    const rows = readFileSync(history, "utf8").trim().split("\n").flatMap(line => {
      try { return [JSON.parse(line)]; } catch { return []; }
    }).filter(r => r && r.blood === row.blood && r.node === row.node && r.platform === row.platform && r.slow === row.slow);
    t.diagnostic(report(rows.slice(-20)));
    t.diagnostic("Local history: " + history);
  } catch (error) {
    t.diagnostic("Could not record Fluid timings: " + error.message);
  }
}

export function measure(t) {
  const row = { at: new Date().toISOString(), node: process.version, platform: process.platform + "-" + process.arch,
    slow: Number(process.env.SLOW) || 0, passed: false };
  try {
    row.commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch { /* A copied fixture can run outside a checkout. */ }
  let begin = performance.now();
  t.after(() => record(t, { ...row, elapsedMs: performance.now() - begin }));
  row.blood = execFileSync("blood", ["--version"], {cwd, encoding:"utf8"}).trim();
  begin = performance.now();
  execFileSync("blood", ["test"], {cwd, stdio:"inherit"});
  row.bloodTestMs = performance.now() - begin;
  const run = performance.now();
  const schedules = JSON.parse(execFileSync("blood", ["run"], {cwd, encoding:"utf8"}));
  row.bloodMs = performance.now() - run;
  const js = performance.now();
  const expected = reference();
  row.jsMs = performance.now() - js;
  assert.deepEqual(schedules, expected);
  const browser = performance.now();
  return { schedules, complete() {
    row.browserMs = performance.now() - browser;
    row.passed = true;
  }};
}
