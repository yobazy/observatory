import { describe, expect, it } from "vitest";
import { buildHome } from "@/nebula/home";
import { EMPTY, type World } from "@/nebula/reducer";
import { agent, project, worktree } from "./fixtures";

const world = (): World => ({
  ...EMPTY,
  loaded: true,
  projects: { p1: project("p1", "observatory", 0), p2: project("p2", "nebula", 1), p3: project("p3", "empty", 2) },
  worktrees: { w1: worktree("w1", "p1"), w1b: worktree("w1b", "p1", "fix-login"), w2: worktree("w2", "p2") },
  agents: {
    old: agent("old", "w1", { status: "needs_feedback", status_changed_at: 100 }),
    new: agent("new", "w2", { status: "needs_feedback", status_changed_at: 900 }),
    work: agent("work", "w1b", { status: "running", recent_prompts: [{ text: "fix the login page", submitted_at: 500 }] }),
    gone: agent("gone", "w1", { archived: true, status: "needs_feedback" }),
  },
});

describe("the home lists", () => {
  it("needs you lists waiting threads, newest first, never archived ones", () => {
    const h = buildHome(world());
    expect(h.needsYou.map((r) => r.agent.id)).toEqual(["new", "old"]);
  });

  it("a priority set on the Mac puts a waiting thread first", () => {
    const h = buildHome(world(), { taskPriorities: { old: "urgent" } });
    expect(h.needsYou.map((r) => r.agent.id)).toEqual(["old", "new"]);
  });

  it("projects keep their order, each with its live threads, the last prompted first", () => {
    const h = buildHome(world());
    expect(h.projects.map((s) => s.project.name)).toEqual(["observatory", "nebula", "empty"]);
    expect(h.projects[0].threads.map((r) => r.agent.id)).toEqual(["work", "old"]);
    expect(h.projects[0].waiting).toBe(1);
    expect(h.projects[0].threads[0].worktree?.branch).toBe("fix-login");
  });

  it("a project priority moves the project", () => {
    const h = buildHome(world(), { projectPriorities: { "/r/nebula": "high" } });
    expect(h.projects.map((s) => s.project.name)).toEqual(["nebula", "observatory", "empty"]);
  });

  it("search matches name, project, branch and the latest prompt, every word", () => {
    expect(buildHome(world(), {}, "login").projects.map((s) => s.threads.map((r) => r.agent.id))).toEqual([["work"]]);
    expect(buildHome(world(), {}, "nebula").needsYou.map((r) => r.agent.id)).toEqual(["new"]);
    expect(buildHome(world(), {}, "fix page").total).toBe(1);
    expect(buildHome(world(), {}, "zzz").projects).toEqual([]);
  });

  it("an empty project shows only when not searching, or when its name matches", () => {
    expect(buildHome(world(), {}, "empty").projects.map((s) => s.project.name)).toEqual(["empty"]);
  });
});
