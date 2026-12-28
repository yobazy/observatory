import { describe, expect, it, vi } from "vitest";

// Home's desk over a fake machine: what becomes of a task when its machine
// goes, and when the app is closed before it started.
const disk = vi.hoisted(() => new Map<string, string>());
vi.mock("react-native", () => ({ AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) }, Platform: { OS: "ios", select: (o: Record<string, unknown>) => o.ios ?? o.default } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => void disk.set(k, v), removeItem: async (k: string) => void disk.delete(k) } }));
vi.mock("expo-router", () => ({ router: { push() {}, dismissTo() {} } }));
vi.mock("@/lib/haptics", () => ({ haptic: { ok() {}, warn() {}, tap() {}, press() {} } }));
vi.mock("@/nebula/boot", () => ({ usedHost() {} }));
vi.mock("@/nebula/useTaskMemory", () => ({ updateTaskMemory: async () => {} }));
const start = vi.hoisted(() => vi.fn());
vi.mock("@/nebula/startTask", async (real) => ({ ...(await real<object>()), startTask: start }));

import { homeDraft, homeOut, takeBackWaiting, type TaskHow } from "@/nebula/homeDesk";
import { rowsBack } from "@/nebula/homeKept";
import { StartError, type StartPlan } from "@/nebula/startTask";
import { untilThere } from "@/nebula/startWait";
import { setApp } from "@/nebula/store";
import { agent } from "./fixtures";
import { machines, settle } from "./hostSim";

const how = (text: string): TaskHow => ({ at: { hostId: "pc", hostName: "pc", projectId: "p1", path: "/p1" } as TaskHow["at"], text, fresh: true, kind: null });
const row = (o: object) => ({ text: "fix it", where: "cart", how: how("fix it"), state: "starting", since: 1_000, ...o });
const back = (o: object, now = 2_000) => rowsBack(JSON.stringify({ rows: [row(o)] }), now)[0];
const one = (id: string) => homeOut.current.find((o) => o.id === id);
const kept = () => (JSON.parse(disk.get("observatory.home") ?? "{}") as { rows?: { text: string; waits?: boolean }[] }).rows ?? [];

describe("a task kept from before the app closed", () => {
  it("goes on if nothing was asked of its machine, and is yours to look for if it was", () => {
    expect(back({ waits: true })).toMatchObject({ state: "held", where: "cart" });
    expect(back({ state: "held" })).toMatchObject({ state: "held" });
    expect(back({})).toMatchObject({ state: "failed", maybe: true });
    expect(back({ state: "failed", note: "no" })).toMatchObject({ state: "failed", note: "no" });
    // Too long ago to start by itself.
    expect(back({ waits: true }, 3 * 86_400_000)).toMatchObject({ state: "failed" });
  });
  it("two stay two, and what isn't a task is left out", () => {
    expect(rowsBack(JSON.stringify({ rows: [row({ waits: true }), row({ waits: true, where: "docs" }), { text: "x" }, null] }), 2_000).map((r) => r.where)).toEqual(["cart", "docs"]);
    expect(rowsBack("{", 0)).toEqual([]);
    expect(rowsBack(JSON.stringify({ draft: "x", waiting: ["y"] }), 0)).toEqual([]);
  });
});

describe("a task on its way", () => {
  it("waits for its machine, kept as waiting, and Cancel gives its words back", async () => {
    const m = machines("pc");
    await m.up("pc", [agent("agent-1", "w1")]);
    m.drop("pc");
    await settle();
    const id = homeOut.send({ text: "fix it", where: "cart", how: how("fix it") });
    void homeOut.go(id);
    await settle();
    expect(one(id)).toMatchObject({ state: "starting", waits: true });
    expect(kept()).toMatchObject([{ text: "fix it", waits: true }]);
    takeBackWaiting(id);
    await settle();
    expect(one(id)).toBeUndefined();
    expect(homeDraft()).toBe("fix it");
    expect(start).not.toHaveBeenCalled();
  });

  it("goes on in the worktree it was making when the connection went meanwhile", async () => {
    const m = machines("pc");
    await m.up("pc", [agent("agent-1", "w1")]);
    const wheres: unknown[] = [];
    start.mockReset();
    start.mockImplementationOnce(async (plan: StartPlan) => {
      wheres.push(plan.what({}, []).where);
      throw new StartError("gone", "worktree", "w9", false, true);
    });
    start.mockImplementationOnce(async (plan: StartPlan) => {
      wheres.push(plan.what({}, []).where);
      return { thread: "t1", name: "agent-2", worktree: "w9", run: "claude" };
    });
    const id = homeOut.send({ text: "tidy up", where: "cart", how: how("tidy up") });
    await homeOut.go(id);
    expect(wheres).toEqual([{ branch: expect.any(String), base: null }, { worktree: "w9" }]);
    expect(one(id)).toMatchObject({ state: "started", thread: "t1" });
  });

  it("remembers the worktree it was making, for an app closed while it waits", async () => {
    const m = machines("pc");
    await m.up("pc", [agent("agent-1", "w1")]);
    start.mockReset();
    start.mockImplementationOnce(async (plan: StartPlan) => {
      plan.what({}, []);
      m.drop("pc");
      throw new StartError("gone", "worktree", null, false, true);
    });
    const id = homeOut.send({ text: "sweep the shed", where: "cart", how: how("sweep the shed") });
    void homeOut.go(id);
    await settle();
    expect(one(id)).toMatchObject({ waits: true });
    const rows = rowsBack(disk.get("observatory.home")!, Date.now());
    expect(rows.find((r) => r.text === "sweep the shed")).toMatchObject({ state: "held", how: { branch: expect.stringContaining("sweep") } });
    takeBackWaiting(id);
    await settle();
  });

  it("isn't started again by itself once its agent was asked for; Retry of one that failed uses its worktree", async () => {
    const m = machines("pc");
    await m.up("pc", [agent("agent-1", "w1")]);
    start.mockReset();
    start.mockRejectedValue(new StartError("look first", "agent", "w1", true));
    const id = homeOut.send({ text: "again", where: "cart", how: how("again") });
    await homeOut.go(id);
    expect(start).toHaveBeenCalledTimes(1);
    expect(one(id)).toMatchObject({ state: "failed", maybe: true });
    expect((one(id)!.how as TaskHow).tree).toBe("w1");
  });
});

it("a machine that removed this phone, or was removed here, isn't waited for", async () => {
  const m = machines("pc");
  await m.up("pc", [agent("agent-1", "w1")]);
  m.drop("pc");
  await settle();
  const wait = untilThere("x1", "pc");
  setApp((s) => ({ booted: true, live: { ...s.live, pc: { ...s.live.pc, socket: "revoked" } } }));
  await expect(wait).rejects.toThrow("Pair again");
  await expect(untilThere("x2", "pc")).rejects.toThrow("Pair again");
});
