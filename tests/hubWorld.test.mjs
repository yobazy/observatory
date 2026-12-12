import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EMPTY, reduce, withLink } from "../src/hub/world.ts";
import { agent, project, worktree } from "./hubFixtures.mjs";

const snap = () => reduce(EMPTY, {
  Snapshot: {
    projects: [project("p1", "obs"), project("p2", "other")],
    worktrees: [worktree("w1", "p1"), worktree("w2", "p2")],
    agents: [agent("a1", "w1", { status: "running" }), agent("a2", "w2")],
    terminals: [{ id: "t1", worktree_id: "w2", name: "sh", sort_order: 0, alive: true, run_command: null }],
  },
});

describe("the world from the daemon's events", () => {
  it("a Snapshot replaces everything and marks it loaded", () => {
    const w = snap();
    assert.equal(w.loaded, true);
    assert.deepEqual(Object.keys(w.agents), ["a1", "a2"]);
    assert.equal(w.worktrees.w2.project_id, "p2");
  });

  it("a status change moves the thread's status, time and unseen", () => {
    const w = reduce(snap(), { StatusChanged: { agent: "a1", status: "needs_feedback", changed_at: 5000, unseen: true } });
    assert.partialDeepStrictEqual(w.agents.a1, { status: "needs_feedback", status_changed_at: 5000, unseen: true });
  });

  it("a status change for a thread it doesn't know leaves the world as it was", () => {
    const w = snap();
    assert.equal(reduce(w, { StatusChanged: { agent: "nope", status: "running", changed_at: 1, unseen: false } }), w);
  });

  it("an upsert adds or replaces one row", () => {
    const w = reduce(snap(), { EntityUpserted: { entity: { Agent: agent("a3", "w1", { name: "fix-login" }) } } });
    assert.equal(w.agents.a3.name, "fix-login");
    const p = reduce(w, { EntityUpserted: { entity: { Project: project("p1", "renamed") } } });
    assert.equal(p.projects.p1.name, "renamed");
  });

  it("removing a project takes its worktrees, threads and terminals with it", () => {
    const w = reduce(snap(), { EntityRemoved: { id: { Project: "p2" } } });
    assert.deepEqual(Object.keys(w.projects), ["p1"]);
    assert.deepEqual(Object.keys(w.worktrees), ["w1"]);
    assert.deepEqual(Object.keys(w.agents), ["a1"]);
    assert.deepEqual(w.terminals, {});
  });

  it("removing a thread drops only it", () => {
    const w = reduce(snap(), { EntityRemoved: { id: { Agent: "a1" } } });
    assert.deepEqual(Object.keys(w.agents), ["a2"]);
  });

  it("a session ending marks its thread not alive", () => {
    const w = reduce(snap(), { SessionExited: { session: { Agent: "a2" }, exit_code: 0 } });
    assert.equal(w.agents.a2.alive, false);
  });

  it("acks, errors and output tails don't change it", () => {
    const w = snap();
    assert.equal(reduce(w, { Ack: { req_id: 1, created: null } }), w);
    assert.equal(reduce(w, { Error: { req_id: 1, message: "no" } }), w);
  });

  it("losing the daemon shows working threads disconnected; a done one keeps its status", () => {
    const w = withLink(snap(), { state: "disconnected", reason: "gone" });
    assert.equal(w.agents.a1.status, "disconnected");
    assert.equal(w.agents.a2.status, "finished");
    assert.deepEqual(w.link, { state: "disconnected", reason: "gone" });
  });
});
