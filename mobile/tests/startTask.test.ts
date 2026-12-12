import { describe, expect, it } from "vitest";
import type { EntityId } from "@shared/nebula/types";
import { startTask, StartError, type StartDeps, type StartPlan } from "@/nebula/startTask";

/** A fake machine: what was asked of it, in order, and the step to fail. */
function machine(fail: Partial<Record<"switch" | "CreateWorktree" | "CreateAgent" | "CreateTerminal", string>> = {}) {
  const asked: unknown[] = [];
  const deps: StartDeps = {
    ensureOn: async (hostId) => {
      asked.push(["on", hostId]);
      if (fail.switch) throw new Error(fail.switch);
    },
    newWorktree: async (project, branch, base) => {
      asked.push(["CreateWorktree", { project, branch, base }]);
      if (fail.CreateWorktree) throw new Error(fail.CreateWorktree);
      return "w-new";
    },
    request: async (variant, body): Promise<EntityId | null> => {
      asked.push([variant, body]);
      if (fail[variant as "CreateAgent"]) throw new Error(fail[variant as "CreateAgent"]);
      return variant === "CreateAgent" ? { Agent: "a-new" } : { Terminal: "t-new" };
    },
    namesIn: (w) => (w === "w-main" ? ["agent-1"] : []),
  };
  return { asked, deps };
}

const plan = (over: Partial<StartPlan> = {}): StartPlan => ({
  hostId: "mac",
  hostName: "sandbox-mac",
  project: "p1",
  where: { branch: "add-a-health-check", base: null },
  run: { kind: "claude" },
  prompt: "add a health check",
  settings: {},
  ...over,
});

const failure = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (e: unknown) => e);
  expect(e).toBeInstanceOf(StartError);
  return e as StartError;
};

describe("Start on New task", () => {
  it("goes to the machine, makes the worktree, then starts the agent in it", async () => {
    const { asked, deps } = machine();
    expect(await startTask(plan(), deps)).toEqual({ thread: "a-new", worktree: "w-new" });
    expect(asked).toEqual([
      ["on", "mac"],
      ["CreateWorktree", { project: "p1", branch: "add-a-health-check", base: null }],
      [
        "CreateAgent",
        {
          worktree: "w-new",
          name: "agent-1",
          kind: "claude",
          custom_harness: null,
          model: null,
          effort: null,
          auto_title: true,
          cloud_prompt: null,
          starting_prompt: "add a health check",
          issue_url: null,
        },
      ],
    ]);
  });

  it("Terminal only in an existing checkout opens a terminal there and makes no worktree", async () => {
    const { asked, deps } = machine();
    expect(await startTask(plan({ where: { worktree: "w-main" }, run: "terminal" }), deps)).toEqual({ terminal: "t-new", worktree: "w-main" });
    expect(asked).toEqual([
      ["on", "mac"],
      ["CreateTerminal", { worktree: "w-main", name: null }],
    ]);
  });

  it("an agent that fails after its worktree was made hands the worktree back for the retry", async () => {
    const { deps } = machine({ CreateAgent: "claude isn't installed" });
    const e = await failure(startTask(plan(), deps));
    expect(e.message).toBe("Made the worktree add-a-health-check, but couldn't start Claude: claude isn't installed");
    expect(e.step).toBe("agent");
    expect(e.worktree).toBe("w-new");
  });

  it("each step's failure says which step, and keeps nothing it didn't make", async () => {
    const sw = await failure(startTask(plan(), machine({ switch: "timed out" }).deps));
    expect([sw.message, sw.step, sw.worktree]).toEqual(["Couldn't switch to sandbox-mac: timed out", "switch", null]);
    const wt = await failure(startTask(plan(), machine({ CreateWorktree: "branch exists" }).deps));
    expect([wt.message, wt.step, wt.worktree]).toEqual(["Couldn't make the worktree add-a-health-check: branch exists", "worktree", null]);
    const term = await failure(startTask(plan({ where: { worktree: "w-main" }, run: "terminal" }), machine({ CreateTerminal: "no pty" }).deps));
    expect([term.message, term.step, term.worktree]).toEqual(["Couldn't open a terminal: no pty", "terminal", null]);
  });

  it("the next agent name is the first one free in that checkout", async () => {
    const { asked, deps } = machine();
    await startTask(plan({ where: { worktree: "w-main" } }), deps);
    expect(asked[1]).toMatchObject(["CreateAgent", { worktree: "w-main", name: "agent-2" }]);
  });
});
