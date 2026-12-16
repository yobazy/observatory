import { describe, expect, it } from "vitest";
import { buildHome, pipelineLine, pipelineRows, type MachinePipelines } from "@/nebula/home";
import type { N8nExecution, N8nSnapshot } from "@shared/nebula/n8nTypes";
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

/** pc's n8n as `n8n_snapshot` gives it: Ingest failing twice since its last
 *  success, Digest fine. */
const run = (id: string, status: string, at: string, failedNode?: string): N8nExecution => ({
  id,
  status,
  startedAt: at,
  stoppedAt: at,
  durationMs: 1000,
  ...(failedNode ? { failedNode, error: `${failedNode} said no` } : {}),
});
const snap = (ingest: N8nExecution[]): N8nSnapshot => ({
  id: "pc_5678",
  baseUrl: "https://pc.example.ts.net:5678",
  health: "ok",
  checkedAt: Date.parse("2026-12-16T09:00:00Z"),
  readAt: Date.parse("2026-12-16T09:00:00Z"),
  retryAt: null,
  workflows: [
    { id: "wf1", name: "Ingest", on: true, hasWebhook: false, executions: ingest },
    { id: "wf2", name: "Digest", on: true, hasWebhook: false, executions: [run("d1", "success", "2026-12-16T08:00:00Z")] },
  ],
});
const failing = [run("e9", "error", "2026-12-16T08:50:00Z", "Fetch feed"), run("e8", "error", "2026-12-16T08:20:00Z", "Fetch feed"), run("e7", "success", "2026-12-16T07:00:00Z")];
const pc = (snapshot: N8nSnapshot, dismissed: Record<string, string> = {}): MachinePipelines => ({
  hostId: "h1",
  hostName: "pc",
  instance: { id: "pc_5678", baseUrl: "https://pc.example.ts.net:5678", addedAt: Date.parse("2026-12-16T00:00:00Z"), health: "ok", checkedAt: null },
  snapshot,
  dismissed,
});

describe("failing pipelines in Next (S148)", () => {
  it("a failing workflow on a machine needs you, folded, in one line", () => {
    const rows = pipelineRows([pc(snap(failing))]);
    expect(rows.map((r) => [r.key, r.instanceId, r.failure.latestId, r.failure.count])).toEqual([["h1/wf1", "pc_5678", "e9", 2]]);
    expect(pipelineLine(rows[0].failure)).toBe("Pipeline · Ingest failed ×2 · Fetch feed");
  });

  it("a dismissal n8n_dismissed returns drops the row, until a newer failure", () => {
    // What the serve answers to n8n_dismissed after n8n_dismiss.
    const dismissed = { wf1: "e9" };
    expect(pipelineRows([pc(snap(failing), dismissed)])).toEqual([]);
    const again = [run("e10", "error", "2026-12-16T08:58:00Z", "Parse"), ...failing];
    const rows = pipelineRows([pc(snap(again), dismissed)]);
    expect(rows.map((r) => [r.failure.latestId, pipelineLine(r.failure)])).toEqual([["e10", "Pipeline · Ingest failed ×3 · Parse"]]);
  });

  it("a workflow that succeeds again, or a machine with no read yet, has no row", () => {
    expect(pipelineRows([pc(snap([run("e11", "success", "2026-12-16T08:59:00Z"), ...failing]))])).toEqual([]);
    expect(pipelineRows([{ ...pc(snap(failing)), snapshot: null }])).toEqual([]);
  });
});
