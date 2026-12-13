import { describe, expect, it } from "vitest";
import { afterStart, draftOf, DRAFTS_MAX, EMPTY, habitOf, openOn, placeFor, putDraft, readMemory, runFor, TASK_MEMORY_KEY, TaskMemoryStore, type TaskMemory } from "@/nebula/taskMemory";
import type { KeyValue } from "@/nebula/putAway";
import type { ProjectGroup } from "@/nebula/projectGroups";

function storage(initial: Record<string, string> = {}, gate?: Promise<void>) {
  const data = { ...initial };
  const kv: KeyValue = {
    getItem: async (k) => {
      await gate;
      return data[k] ?? null;
    },
    setItem: async (k, v) => {
      data[k] = v;
    },
  };
  return Object.assign(kv, { data });
}

const place = (hostId: string, projectId: string, online = true) => ({ hostId, hostName: hostId, projectId, name: projectId, path: `/${hostId}/${projectId}`, online });
const garden: ProjectGroup = { key: "github:acme/garden", name: "garden", detail: "acme/garden", source: "acme/garden", locations: [place("pc", "g1"), place("mac", "g2")] };
const tools: ProjectGroup = { key: "github:acme/tools", name: "tools", detail: "acme/tools", source: "acme/tools", locations: [place("pc", "t1")] };
const groups = [garden, tools];

describe("New task's memory", () => {
  it("a task typed and left is there after a reload; Start clears it and notes the project's habit", async () => {
    const kv = storage();
    const first = new TaskMemoryStore(kv);
    await first.load();
    await first.update((m) => putDraft(m, { hostId: "pc", projectId: "t1" }, { task: "add a health check", branch: "" }, [], 500));

    const reloaded = new TaskMemoryStore(kv);
    await reloaded.load();
    expect(reloaded.current.drafts).toEqual({ "pc/t1": { task: "add a health check", branch: "", at: { hostId: "pc", projectId: "t1" }, t: 500 } });

    await reloaded.update((m) => afterStart(m, { hostId: "pc", projectId: "t1" }, { where: "main", run: "codex" }, 1_000));
    expect(JSON.parse(kv.data[TASK_MEMORY_KEY])).toEqual({
      drafts: {},
      habits: { "pc/t1": { hostId: "pc", where: "main", run: "codex", t: 1_000 } },
      started: { hostId: "pc", projectId: "t1", t: 1_000 },
      read: null,
    });
  });

  it("a change made before the stored copy is read keeps both, and doesn't write over it", async () => {
    let go = () => {};
    const kv = storage({ [TASK_MEMORY_KEY]: JSON.stringify({ habits: { "mac/g2": { hostId: "mac", where: "new", run: "claude", t: 4 } }, read: { hostId: "mac", projectId: "g2", t: 5 } }) }, new Promise<void>((r) => (go = r)));
    const store = new TaskMemoryStore(kv);
    expect(store.ready).toBe(false);
    const writing = store.update((m) => ({ ...putDraft(m, { hostId: "pc", projectId: "t1" }, { task: "fix the gate", branch: "" }, [], 8), read: { hostId: "pc", projectId: "t1", t: 9 } }));
    go();
    await writing;
    expect(store.ready).toBe(true);
    expect(JSON.parse(kv.data[TASK_MEMORY_KEY])).toEqual({
      drafts: { "pc/t1": { task: "fix the gate", branch: "", at: { hostId: "pc", projectId: "t1" }, t: 8 } },
      habits: { "mac/g2": { hostId: "mac", where: "new", run: "claude", t: 4 } },
      started: null,
      read: { hostId: "pc", projectId: "t1", t: 9 },
    });
  });

  it("opens on the project it came from, else the draft's, else the newer of the last started and the last read", () => {
    const m = { ...EMPTY, started: { hostId: "pc", projectId: "t1", t: 10 }, read: { hostId: "mac", projectId: "g2", t: 20 } };
    expect(openOn(groups, { hostId: "pc", projectId: "t1" }, m)).toEqual({ hostId: "pc", projectId: "t1" });
    expect(openOn(groups, null, putDraft(m, { hostId: "pc", projectId: "g1" }, { task: "x", branch: "" }, [], 5))).toEqual({ hostId: "pc", projectId: "g1" });
    expect(openOn(groups, null, m)).toEqual({ hostId: "mac", projectId: "g2" });
    expect(openOn(groups, null, { ...m, started: { hostId: "pc", projectId: "t1", t: 30 } })).toEqual({ hostId: "pc", projectId: "t1" });
    // A project that's gone is passed over; with nothing left, the form takes its first.
    expect(openOn(groups, { hostId: "pc", projectId: "gone" }, { ...EMPTY, read: { hostId: "pc", projectId: "old", t: 1 } })).toBe(null);
  });

  it("a project's habit picks its machine while it's reached, and its agent while it's offered", () => {
    const habit = { hostId: "mac", where: "new" as const, run: "codex", t: 1 };
    expect(placeFor(garden, habit, "pc").hostId).toBe("mac");
    const macDown = { ...garden, locations: [place("pc", "g1"), place("mac", "g2", false)] };
    expect(placeFor(macDown, habit, null).hostId).toBe("pc");
    expect(placeFor(garden, undefined, "mac").hostId).toBe("mac");
    expect(runFor(habit, ["claude", "codex"])).toBe("codex");
    expect(runFor(habit, ["claude"])).toBe("claude");
    expect(runFor({ ...habit, run: "terminal" }, ["claude"])).toBe("terminal");
    expect(runFor(undefined, ["gemini", "claude"])).toBe("gemini");
  });

  it("stored memory that can't be read is left out, the rest kept", () => {
    expect(readMemory("{not json")).toEqual(EMPTY);
    expect(
      readMemory(
        JSON.stringify({
          drafts: { "pc/t1": { task: "   ", branch: "", at: { hostId: "pc", projectId: "t1" } }, x: { task: "no place", branch: "" } },
          habits: { a: { hostId: "pc", where: "somewhere", run: "claude" }, b: { hostId: "pc", where: "main", run: "claude" } },
          started: { hostId: "pc", projectId: "t1" },
          read: { hostId: "pc", projectId: "t1", t: 3 },
        }),
      ),
    ).toEqual({ drafts: {}, habits: { b: { hostId: "pc", where: "main", run: "claude", t: 0 } }, started: null, read: { hostId: "pc", projectId: "t1", t: 3 } });
  });

  it("a project's habit is found again once its origin is known and its group's key changes", () => {
    // Started in garden on pc before its origin came in: one group per machine.
    const m = afterStart(EMPTY, { hostId: "pc", projectId: "g1" }, { where: "main", run: "codex" }, 10);
    const before: ProjectGroup = { key: "local:pc:/pc/g1", name: "garden", detail: "", source: null, locations: [place("pc", "g1")] };
    expect(habitOf(m, before)).toEqual({ hostId: "pc", where: "main", run: "codex", t: 10 });
    // Now github:acme/garden, on both machines.
    expect(habitOf(m, garden)).toEqual({ hostId: "pc", where: "main", run: "codex", t: 10 });
    // A later start on the other machine is the habit from then on.
    const later = afterStart(m, { hostId: "mac", projectId: "g2" }, { where: "new", run: "claude" }, 20);
    expect(habitOf(later, garden)).toEqual({ hostId: "mac", where: "new", run: "claude", t: 20 });
    expect(habitOf(later, tools)).toBe(undefined);
  });

  it("a draft fills the form opened from the tab bar or from its own project, not from another project", () => {
    const m = putDraft(EMPTY, { hostId: "pc", projectId: "t1" }, { task: "fix the gate", branch: "" }, [], 5);
    const shown = (from: { hostId: string; projectId: string } | null) => {
      const at = openOn(groups, from, m);
      return draftOf(m, groups.find((g) => g.locations.some((l) => l.hostId === at?.hostId && l.projectId === at?.projectId)));
    };
    expect(shown(null)).toEqual({ task: "fix the gate", branch: "", at: { hostId: "pc", projectId: "t1" }, t: 5 });
    expect(shown({ hostId: "pc", projectId: "t1" })?.task).toBe("fix the gate");
    // garden's Start a task: an empty form, and tools' draft stays as it was.
    expect(shown({ hostId: "mac", projectId: "g2" })).toBe(null);
    expect(m.drafts["pc/t1"].task).toBe("fix the gate");
    // The same project on another machine is the same project.
    const inGarden = putDraft(EMPTY, { hostId: "pc", projectId: "g1" }, { task: "water", branch: "" }, [], 5);
    expect(draftOf(inGarden, garden)?.task).toBe("water");
  });

  it("a stored copy that can't be read is never written over; the next change reads it again and keeps it", async () => {
    const stored = JSON.stringify({ habits: { "mac/g2": { hostId: "mac", where: "new", run: "claude", t: 4 } }, drafts: { "mac/g2": { task: "water the beds", branch: "", at: { hostId: "mac", projectId: "g2" }, t: 3 } } });
    const data: Record<string, string> = { [TASK_MEMORY_KEY]: stored };
    let reads = 0;
    const kv: KeyValue = {
      getItem: async (k) => {
        if (++reads === 1) throw new Error("storage busy");
        return data[k] ?? null;
      },
      setItem: async (k, v) => {
        data[k] = v;
      },
    };
    const store = new TaskMemoryStore(kv);
    await store.load();
    expect(store.ready).toBe(true);
    await store.update((m) => ({ ...m, read: { hostId: "pc", projectId: "t1", t: 9 } }));
    expect(reads).toBe(2);
    // The second read went through: what was stored is kept, the change added.
    expect(JSON.parse(data[TASK_MEMORY_KEY])).toEqual({
      drafts: { "mac/g2": { task: "water the beds", branch: "", at: { hostId: "mac", projectId: "g2" }, t: 3 } },
      habits: { "mac/g2": { hostId: "mac", where: "new", run: "claude", t: 4 } },
      started: null,
      read: { hostId: "pc", projectId: "t1", t: 9 },
    });
  });

  it("while every read fails, changes last the run and nothing is written", async () => {
    const data: Record<string, string> = { [TASK_MEMORY_KEY]: JSON.stringify({ habits: { "mac/g2": { hostId: "mac", where: "new", run: "claude", t: 4 } } }) };
    const kv: KeyValue = {
      getItem: async () => {
        throw new Error("storage gone");
      },
      setItem: async (k, v) => {
        data[k] = v;
      },
    };
    const store = new TaskMemoryStore(kv);
    await store.update((m) => putDraft(m, { hostId: "pc", projectId: "t1" }, { task: "x", branch: "" }, [], 7));
    await store.update((m) => ({ ...m, read: { hostId: "pc", projectId: "t1", t: 9 } }));
    expect(store.current.drafts["pc/t1"]).toEqual({ task: "x", branch: "", at: { hostId: "pc", projectId: "t1" }, t: 7 });
    expect(JSON.parse(data[TASK_MEMORY_KEY])).toEqual({ habits: { "mac/g2": { hostId: "mac", where: "new", run: "claude", t: 4 } } });
  });
  it("typing, picking or starting in one project leaves another project's draft as it was", () => {
    const pc = (projectId: string) => ({ hostId: "pc", projectId });
    // tools has an unsent task; the form opens on garden.
    let m: TaskMemory = putDraft(EMPTY, pc("t1"), { task: "fix the gate", branch: "" }, [], 10);
    // Typed in garden on pc, then moved to garden on mac (its other place is cleared).
    m = putDraft(m, pc("g1"), { task: "water the beds", branch: "" }, [], 20);
    m = putDraft(m, { hostId: "mac", projectId: "g2" }, { task: "water the beds", branch: "" }, [pc("g1"), pc("g1")], 30);
    // Emptied: garden's draft goes, tools' stays.
    m = putDraft(m, { hostId: "mac", projectId: "g2" }, { task: "", branch: "" }, [pc("g1")], 40);
    expect(m.drafts).toEqual({ "pc/t1": { task: "fix the gate", branch: "", at: pc("t1"), t: 10 } });
    // A Start in garden clears garden's only.
    m = putDraft(m, pc("g1"), { task: "prune", branch: "prune-it" }, [], 50);
    m = afterStart(m, pc("g1"), { where: "new", run: "claude" }, 60);
    expect(m.drafts).toEqual({ "pc/t1": { task: "fix the gate", branch: "", at: pc("t1"), t: 10 } });
  });

  it("a draft cleared by a Start while the stored copy couldn't be read doesn't come back when it's read", async () => {
    const stored = JSON.stringify({ drafts: { "pc/t1": { task: "old words", branch: "", at: { hostId: "pc", projectId: "t1" }, t: 1 } } });
    const data: Record<string, string> = { [TASK_MEMORY_KEY]: stored };
    let reads = 0;
    const kv: KeyValue = {
      getItem: async (k) => {
        if (++reads <= 2) throw new Error("storage busy");
        return data[k] ?? null;
      },
      setItem: async (k, v) => {
        data[k] = v;
      },
    };
    const store = new TaskMemoryStore(kv);
    await store.load();
    // Typed this run (the read fails again), then started.
    await store.update((m) => putDraft(m, { hostId: "pc", projectId: "t1" }, { task: "new words", branch: "" }, [], 5));
    await store.update((m) => afterStart(m, { hostId: "pc", projectId: "t1" }, { where: "new", run: "claude" }, 9));
    expect(reads).toBe(3);
    expect(store.current.drafts).toEqual({});
    expect(JSON.parse(data[TASK_MEMORY_KEY]).drafts).toEqual({});
  });

  it("a draft for a project that's gone doesn't fill the project the form opens on instead", () => {
    // B's draft, B removed since; the thread last read was in tools.
    const m: TaskMemory = { ...putDraft(EMPTY, { hostId: "pc", projectId: "removed" }, { task: "B's task", branch: "" }, [], 50), read: { hostId: "pc", projectId: "t1", t: 40 } };
    const at = openOn(groups, null, m);
    expect(at).toEqual({ hostId: "pc", projectId: "t1" });
    expect(draftOf(m, tools)).toBe(null);
  });

  it("a failed Start's worktree is kept with its draft; round 2's one draft and round 1's habits are still read", () => {
    const m = putDraft(EMPTY, { hostId: "pc", projectId: "t1" }, { task: "", branch: "", worktree: "wt-9" }, [], 5);
    const back = readMemory(JSON.stringify(m));
    expect(draftOf(back, tools)).toEqual({ task: "", branch: "", at: { hostId: "pc", projectId: "t1" }, worktree: "wt-9", t: 5 });
    const old = readMemory(JSON.stringify({ draft: { task: "fix the gate", branch: "", at: { hostId: "pc", projectId: "t1" } }, habits: { "github:acme/garden": { hostId: "mac", where: "main", run: "codex" } } }));
    expect(draftOf(old, tools)).toEqual({ task: "fix the gate", branch: "", at: { hostId: "pc", projectId: "t1" }, t: 0 });
    expect(habitOf(old, garden)).toEqual({ hostId: "mac", where: "main", run: "codex", t: 0 });
  });

  it("drafts older than a month, and past the newest few, are dropped", () => {
    const day = 86_400_000;
    let m = putDraft(EMPTY, { hostId: "pc", projectId: "old" }, { task: "stale", branch: "" }, [], 1);
    for (let i = 0; i < DRAFTS_MAX + 2; i++) m = putDraft(m, { hostId: "pc", projectId: `p${i}` }, { task: `task ${i}`, branch: "" }, [], 31 * day + i);
    expect(Object.keys(m.drafts).length).toBe(DRAFTS_MAX);
    expect(m.drafts["pc/old"]).toBe(undefined);
    expect(m.drafts["pc/p0"]).toBe(undefined);
    expect(m.drafts[`pc/p${DRAFTS_MAX + 1}`].task).toBe(`task ${DRAFTS_MAX + 1}`);
  });
});
