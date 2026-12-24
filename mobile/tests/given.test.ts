import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY } from "@shared/hub/world";
import { watchGiven } from "@/nebula/given";
import { machinesOf } from "@/nebula/fleet";
import { getApp, NO_LIVE, setApp } from "@/nebula/store";
import type { Agent } from "@shared/nebula/types";
import { agent, project, worktree } from "./fixtures";

vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} } }));
vi.mock("react-native", () => ({ AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) }, Platform: { OS: "ios" } }));

// Whose news a thread's is, on the phone (S194): the desktop's rule over
// every paired machine, by what each says of who started its threads.
const T = Date.now() - 60_000;
const up = (agents: Agent[]) => ({
  ...NO_LIVE,
  socket: "up" as const,
  world: { ...EMPTY, loaded: true, link: { state: "connected" as const, daemonPid: 1 }, projects: { p: project("p", "shop") }, worktrees: { w: worktree("w", "p") }, agents: Object.fromEntries(agents.map((a) => [a.id, a])) },
});
const host = (id: string) => ({ id, name: id, url: `http://${id}` }) as unknown as ReturnType<typeof getApp>["hosts"][number];
const shown = (h: string, id: string) => machinesOf(getApp()).find((m) => m.hostId === h)!.world.agents[id].unseen;
const settle = () => new Promise((r) => setTimeout(r, 400));

let stop = () => {};
afterEach(() => {
  stop();
  setApp({ hosts: [], live: {}, given: {} });
});

describe("what went to another agent", () => {
  it("is read on the phone's lists, across machines, until its reply asks you", async () => {
    const lead = agent("lead", "w", { status: "running", status_changed_at: T });
    const kid = agent("kid", "w", { unseen: true, status_changed_at: T });
    const mine = agent("mine", "w", { unseen: true, status_changed_at: T });
    setApp({ hosts: [host("mac"), host("pc")], live: { mac: up([lead]), pc: up([kid, mine]) } });
    let asks = false;
    let replied = () => {};
    const ask = vi.fn(async (h: string) => (h === "mac" ? { kid: { by: "lead", app: false, wrote: false } } : { kid: { by: null, app: true, wrote: false }, mine: { by: null, app: true, wrote: false } }));
    stop = watchGiven({ ask, asks: (_, a) => asks && a.id === "kid", onReplies: (f) => ((replied = f), () => {}) });
    expect(shown("pc", "kid")).toBe(true);
    await settle();
    expect([shown("pc", "kid"), shown("pc", "mine")]).toEqual([false, true]);
    // The thread's own page still has it as it is, to mark it read.
    expect(getApp().live.pc.world.agents.kid.unseen).toBe(true);
    asks = true;
    replied();
    expect(shown("pc", "kid")).toBe(true);
  });

  it("isn't hidden by a machine too old to say", async () => {
    const lead = agent("lead", "w", { status: "running", status_changed_at: T });
    setApp({ hosts: [host("pc")], live: { pc: up([lead, agent("kid", "w", { unseen: true, name: "Review PR #12", status_changed_at: T })]) } });
    stop = watchGiven({ ask: async () => Promise.reject(new Error("not available on the web yet")), asks: () => false, onReplies: () => () => {} });
    await settle();
    expect(shown("pc", "kid")).toBe(true);
  });
});
