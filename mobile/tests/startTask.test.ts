import { afterEach, describe, expect, it, vi } from "vitest";
import { NoAnswer } from "@shared/hub/socket";
import type { EntityId } from "@shared/nebula/types";
import { READ_MS, startTask, StartError, type StartDeps, type StartPlan, type StartWhat } from "@/nebula/startTask";

type Fail = "reach" | "read_settings" | "local_branches" | "CreateWorktree" | "CreateAgent" | "CreateTerminal";

/** A fake machine: what was asked of it, in order, the step to fail, and
 *  the reads that never answer (a dead socket). */
function machine(fail: Partial<Record<Fail, string>> = {}, silent: string[] = []) {
  const asked: unknown[] = [];
  const deps: StartDeps = {
    whenReady: async (hostId) => {
      asked.push(["on", hostId]);
      if (fail.reach) throw new Error(fail.reach);
    },
    read: async <T,>(cmd: string, args: Record<string, unknown>): Promise<T> => {
      asked.push([cmd, args]);
      if (silent.includes(cmd)) return new Promise<T>(() => {});
      if (fail[cmd as Fail]) throw new Error(fail[cmd as Fail]);
      return (cmd === "read_settings" ? { default_agent: "codex", agent_models: { codex: "gpt-5" } } : ["main", "add-a-health-check"]) as T;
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

const plan = (over: Partial<StartWhat> = {}, known: Partial<Pick<StartPlan, "settings" | "branches">> = {}): StartPlan => ({
  hostId: "mac",
  hostName: "sandbox-mac",
  settings: {},
  branches: [],
  repo: "/mac/p1",
  ...known,
  what: () => ({ project: "p1", where: { branch: "add-a-health-check", base: null }, run: { kind: "claude" }, prompt: "add a health check", ...over }),
});

const failure = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (e: unknown) => e);
  expect(e).toBeInstanceOf(StartError);
  return e as StartError;
};

describe("Start on New task", () => {
  it("goes to the machine, makes the worktree, then starts the agent in it", async () => {
    const { asked, deps } = machine();
    expect(await startTask(plan(), deps)).toEqual({ thread: "a-new", name: "agent-1", worktree: "w-new", run: "claude" });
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
    expect(await startTask(plan({ where: { worktree: "w-main" }, run: "terminal" }), deps)).toEqual({ terminal: "t-new", worktree: "w-main", run: "terminal" });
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
    const sw = await failure(startTask(plan(), machine({ reach: "timed out" }).deps));
    expect([sw.message, sw.step, sw.worktree]).toEqual(["Couldn't reach sandbox-mac: timed out", "reach", null]);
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

  it("Settings › Agents and the branches not in yet are read once the machine is reached, and what's asked is made from them", async () => {
    const { asked, deps } = machine();
    const seen: unknown[] = [];
    const p: StartPlan = {
      ...plan({}, { settings: null, branches: null }),
      what: (settings, branches) => {
        seen.push(settings, branches);
        return { project: "p1", where: { branch: branches.includes("add-a-health-check") ? "add-a-health-check-2" : "add-a-health-check", base: null }, run: { kind: "codex" }, prompt: "" };
      },
    };
    expect(await startTask(p, deps)).toEqual({ thread: "a-new", name: "agent-1", worktree: "w-new", run: "codex" });
    expect(seen).toEqual([{ default_agent: "codex", agent_models: { codex: "gpt-5" } }, ["main", "add-a-health-check"]]);
    expect(asked.slice(0, 4)).toEqual([
      ["on", "mac"],
      ["read_settings", {}],
      ["local_branches", { repo: "/mac/p1" }],
      ["CreateWorktree", { project: "p1", branch: "add-a-health-check-2", base: null }],
    ]);
  });

  it("Settings › Agents that can't be read stop Start, rather than it going on with the defaults", async () => {
    const { asked, deps } = machine({ read_settings: "permission denied" });
    const e = await failure(startTask(plan({}, { settings: null }), deps));
    expect([e.message, e.step, e.worktree]).toEqual(["Couldn't read Settings › Agents on sandbox-mac: permission denied", "settings", null]);
    expect(asked.map((a) => (a as unknown[])[0])).toEqual(["on", "read_settings"]);
    const b = await failure(startTask(plan({}, { branches: null }), machine({ local_branches: "not a git repository" }).deps));
    expect([b.message, b.step]).toEqual(["Couldn't read the branches on sandbox-mac: not a git repository", "branches"]);
  });

  afterEach(() => vi.useRealTimers());

  it("a read that never answers (a dead socket) fails after READ_MS, and nothing is made", async () => {
    vi.useFakeTimers();
    const { asked, deps } = machine({}, ["read_settings"]);
    const going = startTask(plan({}, { settings: null }), deps).then(
      () => null,
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(READ_MS - 1);
    expect(asked.map((a) => (a as unknown[])[0])).toEqual(["on", "read_settings"]);
    await vi.advanceTimersByTimeAsync(1);
    const e = (await going) as StartError;
    expect(e).toBeInstanceOf(StartError);
    expect([e.message, e.step]).toEqual(["Couldn't read Settings › Agents on sandbox-mac: no answer in 8 s", "settings"]);
    expect(asked.map((a) => (a as unknown[])[0])).toEqual(["on", "read_settings"]);
  });
});

it("says it may have started when the connection went before the answer", async () => {
  const { deps } = machine();
  const e = await failure(startTask(plan(), { ...deps, request: () => Promise.reject(new NoAnswer("Closed.")) }));
  expect(e.maybe).toBe(true);
  const refused = machine({ CreateAgent: "no such agent" });
  expect((await failure(startTask(plan(), refused.deps))).maybe).toBe(false);
});
