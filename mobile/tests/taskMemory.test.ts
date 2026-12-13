import { describe, expect, it } from "vitest";
import { afterStart, EMPTY, openOn, placeFor, readMemory, runFor, TASK_MEMORY_KEY, TaskMemoryStore } from "@/nebula/taskMemory";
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
    await first.update((m) => ({ ...m, draft: { task: "add a health check", branch: "", at: { hostId: "pc", projectId: "t1" } } }));

    const reloaded = new TaskMemoryStore(kv);
    await reloaded.load();
    expect(reloaded.current.draft).toEqual({ task: "add a health check", branch: "", at: { hostId: "pc", projectId: "t1" } });

    await reloaded.update((m) => afterStart(m, "github:acme/tools", { hostId: "pc", projectId: "t1" }, { where: "main", run: "codex" }, 1_000));
    expect(JSON.parse(kv.data[TASK_MEMORY_KEY])).toEqual({
      draft: null,
      habits: { "github:acme/tools": { hostId: "pc", where: "main", run: "codex" } },
      started: { hostId: "pc", projectId: "t1", t: 1_000 },
      read: null,
    });
  });

  it("a change made before the stored copy is read keeps both, and doesn't write over it", async () => {
    let go = () => {};
    const kv = storage({ [TASK_MEMORY_KEY]: JSON.stringify({ habits: { "github:acme/garden": { hostId: "mac", where: "new", run: "claude" } }, read: { hostId: "mac", projectId: "g2", t: 5 } }) }, new Promise<void>((r) => (go = r)));
    const store = new TaskMemoryStore(kv);
    expect(store.ready).toBe(false);
    const writing = store.update((m) => ({ ...m, draft: { task: "fix the gate", branch: "", at: null }, read: { hostId: "pc", projectId: "t1", t: 9 } }));
    go();
    await writing;
    expect(store.ready).toBe(true);
    expect(JSON.parse(kv.data[TASK_MEMORY_KEY])).toEqual({
      draft: { task: "fix the gate", branch: "", at: null },
      habits: { "github:acme/garden": { hostId: "mac", where: "new", run: "claude" } },
      started: null,
      read: { hostId: "pc", projectId: "t1", t: 9 },
    });
  });

  it("opens on the project it came from, else the draft's, else the newer of the last started and the last read", () => {
    const m = { ...EMPTY, started: { hostId: "pc", projectId: "t1", t: 10 }, read: { hostId: "mac", projectId: "g2", t: 20 } };
    expect(openOn(groups, { hostId: "pc", projectId: "t1" }, m)).toEqual({ hostId: "pc", projectId: "t1" });
    expect(openOn(groups, null, { ...m, draft: { task: "x", branch: "", at: { hostId: "pc", projectId: "g1" } } })).toEqual({ hostId: "pc", projectId: "g1" });
    expect(openOn(groups, null, m)).toEqual({ hostId: "mac", projectId: "g2" });
    expect(openOn(groups, null, { ...m, started: { hostId: "pc", projectId: "t1", t: 30 } })).toEqual({ hostId: "pc", projectId: "t1" });
    // A project that's gone is passed over; with nothing left, the form takes its first.
    expect(openOn(groups, { hostId: "pc", projectId: "gone" }, { ...EMPTY, read: { hostId: "pc", projectId: "old", t: 1 } })).toBe(null);
  });

  it("a project's habit picks its machine while it's reached, and its agent while it's offered", () => {
    const habit = { hostId: "mac", where: "new" as const, run: "codex" };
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
          draft: { task: "   ", branch: "" },
          habits: { a: { hostId: "pc", where: "somewhere", run: "claude" }, b: { hostId: "pc", where: "main", run: "claude" } },
          started: { hostId: "pc", projectId: "t1" },
          read: { hostId: "pc", projectId: "t1", t: 3 },
        }),
      ),
    ).toEqual({ draft: null, habits: { b: { hostId: "pc", where: "main", run: "claude" } }, started: null, read: { hostId: "pc", projectId: "t1", t: 3 } });
  });
});
