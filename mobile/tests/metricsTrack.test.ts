import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "@shared/nebula/types";
import { startTask, type StartDeps, type StartPlan } from "@/nebula/startTask";
import { listen } from "@/metrics/track";

/** What the phone's action modules noted for the metrics (S79). */
function noted() {
  const out: unknown[] = [];
  listen({
    track: (k, n, f, hostId) => out.push([k, n, f, hostId]),
    taskStarted: (key) => out.push(["started", key]),
    flush: async () => {},
  });
  return out;
}
afterEach(() => listen(null));

const deps = (failAt?: "CreateWorktree" | "CreateAgent"): StartDeps => ({
  whenReady: async () => {},
  newWorktree: async () => {
    if (failAt === "CreateWorktree") throw new Error("branch exists");
    return "w-new";
  },
  request: async (): Promise<EntityId | null> => {
    if (failAt === "CreateAgent") throw new Error("no such CLI");
    return { Agent: "a-new" };
  },
  namesIn: () => [],
});

const plan: StartPlan = {
  hostId: "pc",
  hostName: "sandbox-pc",
  project: "p1",
  where: { branch: "fix-login", base: null },
  run: { kind: "claude" },
  prompt: "fix the login page",
  settings: {},
};

describe("Start, as the metrics see it", () => {
  it("notes the worktree, the start and the thread to time, and nothing of the task", async () => {
    const out = noted();
    await startTask(plan, deps());
    expect(out).toEqual([
      ["action", "worktree.new", { ok: true }, "pc"],
      ["action", "task.start", { ok: true, kind: "claude" }, "pc"],
      ["started", "pc/a-new"],
    ]);
  });

  it("notes the step a failed start stopped at, and a worktree made on the way", async () => {
    const out = noted();
    await startTask(plan, deps("CreateWorktree")).catch(() => {});
    await startTask(plan, deps("CreateAgent")).catch(() => {});
    expect(out).toEqual([
      ["action", "worktree.new", { ok: false }, "pc"],
      ["action", "task.start", { ok: false, step: "worktree", kind: "claude" }, "pc"],
      ["action", "worktree.new", { ok: true }, "pc"],
      ["action", "task.start", { ok: false, step: "agent", kind: "claude" }, "pc"],
    ]);
  });

  it("does nothing when nothing listens", async () => {
    await expect(startTask(plan, deps())).resolves.toEqual({ thread: "a-new", worktree: "w-new" });
  });
});
