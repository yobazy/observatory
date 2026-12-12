import { describe, expect, it } from "vitest";
import { EMPTY, reduce, withLink, type World } from "@/nebula/reducer";
import { agent, project, worktree } from "./fixtures";

const snap = (): World =>
  reduce(EMPTY, {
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
    expect(w.loaded).toBe(true);
    expect(Object.keys(w.agents)).toEqual(["a1", "a2"]);
    expect(w.worktrees.w2.project_id).toBe("p2");
  });

  it("a status change moves the thread's status, time and unseen", () => {
    const w = reduce(snap(), { StatusChanged: { agent: "a1", status: "needs_feedback", changed_at: 5000, unseen: true } });
    expect(w.agents.a1).toMatchObject({ status: "needs_feedback", status_changed_at: 5000, unseen: true });
  });

  it("a status change for a thread it doesn't know leaves the world as it was", () => {
    const w = snap();
    expect(reduce(w, { StatusChanged: { agent: "nope", status: "running", changed_at: 1, unseen: false } })).toBe(w);
  });

  it("an upsert adds or replaces one row", () => {
    const w = reduce(snap(), { EntityUpserted: { entity: { Agent: agent("a3", "w1", { name: "fix-login" }) } } });
    expect(w.agents.a3.name).toBe("fix-login");
    const p = reduce(w, { EntityUpserted: { entity: { Project: project("p1", "renamed") } } });
    expect(p.projects.p1.name).toBe("renamed");
  });

  it("removing a project takes its worktrees, threads and terminals with it", () => {
    const w = reduce(snap(), { EntityRemoved: { id: { Project: "p2" } } });
    expect(Object.keys(w.projects)).toEqual(["p1"]);
    expect(Object.keys(w.worktrees)).toEqual(["w1"]);
    expect(Object.keys(w.agents)).toEqual(["a1"]);
    expect(w.terminals).toEqual({});
  });

  it("removing a thread drops only it", () => {
    const w = reduce(snap(), { EntityRemoved: { id: { Agent: "a1" } } });
    expect(Object.keys(w.agents)).toEqual(["a2"]);
  });

  it("a session ending marks its thread not alive", () => {
    const w = reduce(snap(), { SessionExited: { session: { Agent: "a2" }, exit_code: 0 } });
    expect(w.agents.a2.alive).toBe(false);
  });

  it("acks, errors and output tails don't change it", () => {
    const w = snap();
    expect(reduce(w, { Ack: { req_id: 1, created: null } })).toBe(w);
    expect(reduce(w, { Error: { req_id: 1, message: "no" } })).toBe(w);
  });

  it("losing the daemon shows working threads disconnected; a done one keeps its status", () => {
    const w = withLink(snap(), { state: "disconnected", reason: "gone" });
    expect(w.agents.a1.status).toBe("disconnected");
    expect(w.agents.a2.status).toBe("finished");
    expect(w.link).toEqual({ state: "disconnected", reason: "gone" });
  });
});
