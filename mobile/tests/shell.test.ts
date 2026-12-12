import { describe, expect, it } from "vitest";
import type { EntityId, TerminalTab } from "@shared/nebula/types";
import { EMPTY, type World } from "@/nebula/reducer";
import { openShell, shellPlace, type ShellAt, type ShellDeps } from "@/nebula/shell";
import { project, worktree } from "./fixtures";

const tab = (id: string, worktree_id: string, over: Partial<TerminalTab> = {}): TerminalTab => ({
  id,
  worktree_id,
  name: "phone",
  sort_order: 0,
  alive: true,
  run_command: null,
  ...over,
});

const world = (over: Partial<World> = {}): World => ({
  ...EMPTY,
  loaded: true,
  projects: { p2: project("p2", "notes", 1), p1: project("p1", "garden", 0) },
  worktrees: {
    w1: { ...worktree("w1", "p1", "fix-login"), sort_order: 0 },
    w0: { ...worktree("w0", "p1"), sort_order: 1 },
    w2: worktree("w2", "p2"),
  },
  ...over,
});

/** A fake machine: what was asked of it, in order. */
function machine(w: World, fail: { switch?: string; create?: string } = {}) {
  const asked: unknown[] = [];
  const deps: ShellDeps = {
    ensureOn: async (hostId) => {
      asked.push(["on", hostId]);
      if (fail.switch) throw new Error(fail.switch);
    },
    world: () => w,
    request: async (variant, body): Promise<EntityId | null> => {
      asked.push([variant, body]);
      if (fail.create) throw new Error(fail.create);
      return { Terminal: "t-new" };
    },
  };
  return { asked, deps };
}

const at = (where: ShellAt["where"]): ShellAt => ({ hostId: "mac", hostName: "sandbox-mac", where });

describe("a terminal on a machine from the phone", () => {
  it("opens in a project's main checkout, named phone, on that machine", async () => {
    const { asked, deps } = machine(world());
    expect(await openShell(at({ project: "p1" }), deps)).toEqual({ terminal: "t-new", worktree: "w0", reused: false });
    expect(asked).toEqual([
      ["on", "mac"],
      ["CreateTerminal", { worktree: "w0", name: "phone" }],
    ]);
  });

  it("opens in the checkout asked for", async () => {
    const { asked, deps } = machine(world());
    expect((await openShell(at({ worktree: "w1" }), deps)).worktree).toBe("w1");
    expect(asked[1]).toEqual(["CreateTerminal", { worktree: "w1", name: "phone" }]);
  });

  it("opens the machine's own in the first project's main checkout", async () => {
    const { asked, deps } = machine(world());
    expect((await openShell(at("machine"), deps)).worktree).toBe("w0");
    expect(asked[1]).toEqual(["CreateTerminal", { worktree: "w0", name: "phone" }]);
  });

  it("opens the checkout's live phone terminal again instead of making another", async () => {
    const terminals = {
      t1: tab("t1", "w0", { alive: false }),
      t2: tab("t2", "w0", { name: "dev server" }),
      t3: tab("t3", "w0", { sort_order: 2 }),
      t4: tab("t4", "w1"),
    };
    const { asked, deps } = machine(world({ terminals }));
    expect(await openShell(at({ project: "p1" }), deps)).toEqual({ terminal: "t3", worktree: "w0", reused: true });
    expect(asked).toEqual([["on", "mac"]]);
  });

  it("says a machine with no projects has nowhere to open one, and asks nothing", async () => {
    const { asked, deps } = machine({ ...EMPTY, loaded: true });
    await expect(openShell(at("machine"), deps)).rejects.toThrow(
      "No projects on sandbox-mac yet: a terminal opens in a project's folder. Add one first.",
    );
    expect(asked).toEqual([["on", "mac"]]);
  });

  it("says a project that's gone from the machine is gone", async () => {
    const { deps } = machine(world({ worktrees: {} }));
    await expect(openShell(at({ project: "p1" }), deps)).rejects.toThrow("garden isn't on sandbox-mac any more.");
  });

  it("says which step failed", async () => {
    await expect(openShell(at({ project: "p1" }), machine(world(), { switch: "sandbox-mac didn't answer in time." }).deps)).rejects.toThrow(
      "Couldn't switch to sandbox-mac: sandbox-mac didn't answer in time.",
    );
    await expect(openShell(at({ project: "p1" }), machine(world(), { create: "no such worktree" }).deps)).rejects.toThrow(
      "Couldn't open a terminal: no such worktree",
    );
  });

  it("titles a terminal with its project, and its branch off the main checkout", () => {
    const w = world();
    expect(shellPlace(w, tab("t", "w0"))).toBe("garden");
    expect(shellPlace(w, tab("t", "w1"))).toBe("garden · fix-login");
    expect(shellPlace(w, tab("t", "gone"))).toBe(null);
  });
});
