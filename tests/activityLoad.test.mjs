import test from "node:test";
import assert from "node:assert/strict";
import { capacity, loadRows, loud, segments, shareText } from "../src/nebula/activityLoad.ts";

const GB = 1024 ** 3;
const world = {
  projects: { p: { id: "p", name: "shop" }, q: { id: "q", name: "shop" } },
  worktrees: {
    w: { id: "w", project_id: "p", path: "/code/shop", branch: "main" },
    // The same path on another machine.
    v: { id: "v", project_id: "q", path: "/code/shop", branch: "main" },
  },
  agents: { a: { id: "a", name: "Cart Sync", worktree_id: "w" }, b: { id: "b", name: "Reindex", worktree_id: "v" } },
  terminals: {},
  machineOf: { q: "pc", v: "pc", b: "pc" },
};
const proc = (pid, cpu, memory, more = {}) => ({ pid, cpu, memory, name: `n${pid}`, worktree: "/code/shop", sessionRoot: null, paused: false, ports: [], ...more });

test("a thread's row holds all it started, and the rest of the project is a row of its own", () => {
  const rows = loadRows(world, null, [proc(1, 5, 10, { sessionRoot: 1, agentId: "a" }), proc(2, 80, 20, { sessionRoot: 1 }), proc(3, 7, 30)], [{ name: "Chrome", cpu: 40, memory: 50, count: 9 }]);
  assert.deepEqual(rows.map((r) => [r.kind, r.name, r.cpu, r.memory, r.count]), [
    ["session", "Cart Sync", 85, 30, 2],
    ["project", "shop", 7, 30, 1],
    ["app", "Chrome", 40, 50, 9],
  ]);
  assert.equal(rows[0].root.pid, 1);
});

test("another machine's processes go to its own threads and projects, though the paths are the same", () => {
  const rows = loadRows(world, "pc", [proc(1, 5, 10, { sessionRoot: 1, agentId: "b" }), proc(3, 7, 30)], null);
  assert.deepEqual(rows.map((r) => [r.name, r.projectId]), [["Reindex", "q"], ["shop", "q"]]);
});

test("a child whose session's own process has gone counts under its project", () => {
  const [row] = loadRows(world, null, [proc(9, 1, 1, { sessionRoot: 4 })], null);
  assert.equal(row.kind, "project");
});

const row = (key, kind, cpu) => ({ key, kind, name: key, procs: [], count: 1, cpu, memory: 0 });

test("the bar adds up to the machine's own meter: what nothing listed explains is a part too", () => {
  // Ten cores, half in use: a thread on two of them, an app on one.
  const parts = segments([row("app", "app", 100), row("thread", "session", 200)], "cpu", 1000, 0.5);
  assert.deepEqual(parts.map((p) => [p.key, Math.round(p.share * 100)]), [["thread", 20], ["app", 10], ["rest", 20]]);
});

test("rows that say more than the meter are drawn in to fit it", () => {
  const parts = segments([row("a", "session", 600), row("b", "app", 200)], "cpu", 1000, 0.4);
  assert.deepEqual(parts.map((p) => [p.key, Math.round(p.share * 100)]), [["a", 30], ["b", 10]]);
});

test("a listed row stays until it's well under the line, and a paused one always does", () => {
  const near = row("near", "session", 12);
  assert.deepEqual([...loud([near], "cpu", 1000, new Set())], []);
  assert.deepEqual([...loud([near], "cpu", 1000, new Set(["near"]))], ["near"]);
  assert.deepEqual([...loud([row("near", "session", 5)], "cpu", 1000, new Set(["near"]))], []);
  assert.deepEqual([...loud([{ ...row("held", "session", 0), procs: [{ paused: true }] }], "cpu", 1000, new Set())], ["held"]);
});

test("shares are of the whole machine, and none when its size isn't known", () => {
  assert.equal(capacity("cpu", { cpus: 12, memory: null }), 1200);
  assert.equal(capacity("memory", { cpus: 12, memory: { total: 32 * GB } }), 32 * GB);
  assert.equal(capacity("memory", { cpus: 12, memory: null }), null);
  assert.equal(capacity("cpu", null), null);
  assert.deepEqual([0.181, 0.0996, 0.052, 0.02, 0.0001].map(shareText), ["18%", "10%", "5.2%", "2%", "0%"]);
});
