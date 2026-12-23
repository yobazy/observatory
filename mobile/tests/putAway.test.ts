import { describe, expect, it } from "vitest";
import { PUT_AWAY_KEY, PutAway, type KeyValue } from "@/nebula/putAway";

/** The phone's storage, in memory; reads wait for `gate` when given. */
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

describe("decisions put away on the phone", () => {
  it("stay away after a reload, each by its machine, thread and entry", async () => {
    const kv = storage();
    const first = new PutAway(kv);
    await first.load();
    await first.add(["pc/agent-1:4", "pc/agent-1:2"]);
    await first.add(["mac/agent-1:p1700"]);
    expect(JSON.parse(kv.data[PUT_AWAY_KEY])).toEqual(["pc/agent-1:4", "pc/agent-1:2", "mac/agent-1:p1700"]);

    const reloaded = new PutAway(kv);
    expect([...reloaded.current]).toEqual([]);
    await reloaded.load();
    expect([...reloaded.current]).toEqual(["pc/agent-1:4", "pc/agent-1:2", "mac/agent-1:p1700"]);
  });

  it("one put away before the stored list is read keeps both, and the stored list isn't written over", async () => {
    let go = () => {};
    const kv = storage({ [PUT_AWAY_KEY]: '["pc/agent-1:4"]' }, new Promise<void>((r) => (go = r)));
    const away = new PutAway(kv);
    let told = 0;
    away.subscribe(() => told++);
    const adding = away.add(["mac/agent-3:9"]);
    // Away at once, before anything is read.
    expect(away.current.has("mac/agent-3:9")).toBe(true);
    go();
    await adding;
    expect([...away.current].sort()).toEqual(["mac/agent-3:9", "pc/agent-1:4"]);
    expect(JSON.parse(kv.data[PUT_AWAY_KEY]).sort()).toEqual(["mac/agent-3:9", "pc/agent-1:4"]);
    expect(told).toBe(2);
  });

  it("keeps them for this run when storage fails", async () => {
    const away = new PutAway({ getItem: () => Promise.reject(new Error("gone")), setItem: () => Promise.reject(new Error("full")) });
    await away.add(["pc/agent-1:4"]);
    expect([...away.current]).toEqual(["pc/agent-1:4"]);
  });

  it("Undo of a put-away brings back only those, after a reload too", async () => {
    const kv = storage({ [PUT_AWAY_KEY]: '["pc/agent-1:4"]' });
    const away = new PutAway(kv);
    await away.add(["mac/agent-3:9", "mac/agent-5:2"]);
    await away.remove(["mac/agent-3:9", "mac/agent-5:2"]);
    expect([...away.current]).toEqual(["pc/agent-1:4"]);
    const reloaded = new PutAway(kv);
    await reloaded.load();
    expect([...reloaded.current]).toEqual(["pc/agent-1:4"]);
  });

  it("what a machine hasn't been told waits, over a reload, until it takes it; everything from before machines kept them does", async () => {
    const kv = storage({ [PUT_AWAY_KEY]: '["pc/agent-1:4","mac/agent-1:2"]' });
    const away = new PutAway(kv);
    await away.load();
    expect(away.unsent("pc")).toEqual({ away: ["agent-1:4"], back: [] });
    await away.took("pc", ["agent-1:4"], true);
    await away.add(["pc/agent-3:9"]);
    await away.remove(["pc/agent-1:4"]);
    const reloaded = new PutAway(kv);
    await reloaded.load();
    expect(reloaded.unsent("pc")).toEqual({ away: ["agent-3:9"], back: ["agent-1:4"] });
    expect(reloaded.unsent("mac")).toEqual({ away: ["agent-1:2"], back: [] });
    // Put away and brought back while it was being told: it hears both.
    await reloaded.remove(["pc/agent-3:9"]);
    await reloaded.took("pc", ["agent-3:9"], true);
    expect(reloaded.unsent("pc")).toEqual({ away: [], back: ["agent-3:9", "agent-1:4"] });
  });

  it("a machine's list takes the place of its own only, less what it hasn't been told", async () => {
    const away = new PutAway(storage({ [PUT_AWAY_KEY]: '["pc/agent-1:4","mac/agent-1:2"]' }));
    await away.load();
    await away.took("pc", ["agent-1:4"], true);
    await away.add(["pc/agent-3:9"]);
    await away.heard("pc", ["agent-5:1", "agent-6:1"]);
    expect([...away.current].sort()).toEqual(["mac/agent-1:2", "pc/agent-3:9", "pc/agent-5:1", "pc/agent-6:1"]);
    await away.remove(["pc/agent-6:1"]);
    await away.heard("pc", ["agent-5:1", "agent-6:1"]);
    expect([...away.current].sort()).toEqual(["mac/agent-1:2", "pc/agent-3:9", "pc/agent-5:1"]);
  });
});
