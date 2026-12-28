import { afterEach, describe, expect, it, vi } from "vitest";

// A thread's label on the phone over the real connection to a fake machine:
// the Decisions list, the machine's word on a usage limit and its link, with
// React Native stood in for. Outside a component a store's hook subscribes
// and reads.
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  Platform: { OS: "web", select: (o: Record<string, unknown>) => o.web ?? o.default },
}));
vi.mock("@react-native-async-storage/async-storage", () => {
  const disk = new Map<string, string>();
  return { default: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => void disk.set(k, v), removeItem: async (k: string) => void disk.delete(k) } };
});
vi.mock("react", () => ({
  createContext: () => null,
  useContext: () => null,
  useCallback: (f: unknown) => f,
  useRef: (v: unknown) => ({ current: v }),
  useState: (v: unknown) => [typeof v === "function" ? (v as () => unknown)() : v, () => {}],
  useEffect: () => {},
  useSyncExternalStore: (sub: (f: () => void) => void, get: () => unknown) => (sub(() => {}), get()),
  useMemo: (f: () => unknown) => f(),
}));

import { putAway, useDecisions } from "@/nebula/decisions";
import { liveOf, getApp } from "@/nebula/store";
import { stopsIn, useLoudest, useStanding, useStops, useThreadWord } from "@/nebula/threadState";
import type { AutoContinue, ThreadHealth } from "@shared/nebula/sessionHealth";
import type { Agent } from "@shared/nebula/types";
import { agent } from "./fixtures";
import { machines, said, settle } from "./hostSim";

const CARD = "**Ship it**\n\n**Needs you**\n1. Ship?  A today · B Monday (recommended)\n\n**🟠 Keep open: waiting on you**";
const MIN = 60_000;
const now = (id: string) => liveOf(getApp(), "pc").world.agents[id];
const word = (id: string) => useThreadWord("pc", now(id));
const listed = (id: string) => useDecisions().list.some((d) => d.key === `pc/${id}`);

async function until(m: ReturnType<typeof machines>, ok: () => boolean) {
  const t0 = Date.now();
  while (!ok()) {
    if (Date.now() - t0 > 3_000) throw new Error("timed out");
    await m.answer("pc");
    await new Promise((r) => setTimeout(r, 50));
  }
}
/** The list's reads all answered: nothing left for the next test's to wait behind. */
async function read(m: ReturnType<typeof machines>) {
  for (let i = 0; i < 14; i++) {
    await m.answer("pc");
    await new Promise((r) => setTimeout(r, 50));
  }
}
let last: ReturnType<typeof machines> | null = null;
afterEach(async () => {
  if (last) await read(last);
});
async function open(id: string, over: Partial<Agent> = {}, reply = CARD) {
  const a = agent(id, "w1", { status_changed_at: Date.now() - MIN, ...over });
  const m = (last = machines("pc"));
  m.transcript(id, [said(2, "ship it", "you"), said(3, reply, "claude")]);
  await m.up("pc", [a]);
  useDecisions();
  return { m, a };
}

describe("a thread's label on the phone", () => {
  it("needs you while its question is in Decisions, says Working once answered, and Done when that ends", async () => {
    const { m, a } = await open("t1");
    await until(m, () => listed("t1"));
    expect(word("t1")).toBe("Needs you");
    m.world("pc", [{ ...a, status: "running", status_changed_at: Date.now() }]);
    await settle();
    expect(word("t1")).toBe("Working");
    m.transcript("t1", [said(2, "ship it", "you"), said(3, CARD, "claude"), said(4, "1 A", "you"), said(5, "Shipped.", "claude")]);
    m.world("pc", [{ ...a, status_changed_at: Date.now() + 1 }]);
    await read(m);
    expect(listed("t1")).toBe(false);
    expect(word("t1")).toBe("Done");
  });

  it("drops it when the question is put away", async () => {
    const { m } = await open("t2");
    await until(m, () => listed("t2"));
    const d = useDecisions().list.find((x) => x.key === "pc/t2")!;
    putAway(d);
    await until(m, () => !listed("t2"));
    expect(word("t2")).toBe("Done");
  });

  it("is Offline, not Done, while its machine is away, and needs you again once that is back", async () => {
    const { m, a } = await open("t3");
    await until(m, () => listed("t3"));
    m.drop("pc");
    // Its question goes off the list a moment after.
    await new Promise((r) => setTimeout(r, 500));
    expect(listed("t3")).toBe(false);
    expect(word("t3")).toBe("Offline");
    await m.back("pc", [a]);
    await until(m, () => listed("t3"));
    expect(word("t3")).toBe("Needs you");
  });
});

describe("a usage limit on the phone", () => {
  const at = Date.now() - MIN;
  const text = "You've hit your session limit";
  const cont = (over: Partial<AutoContinue>): AutoContinue => ({ stopAt: at, text, resetAt: Date.now() + 60 * MIN, at: Date.now() + 61 * MIN, state: "scheduled", fullAt: at, ...over });
  const health = (id: string, over: Partial<ThreadHealth>): ThreadHealth => ({ agent: id, context: null, compactions: [], continue: null, limit: { at, text, full: true, until: null, menu: true, odd: null }, noCompact: false, noContinue: false, ...over });

  // nebula isn't told a Claude turn ended at a limit: it still has it at work.
  const stopped = { status: "running", status_changed_at: at - MIN } as const;

  it("says so though nebula has the thread at work, until it goes on by itself", async () => {
    const { m, a } = await open("l1", stopped, text);
    m.says("pc", "observatory://health", health("l1", { continue: cont({}) }));
    await settle();
    expect(word("l1")).toBe("Limit reached");
    expect([...stopsIn(useStops()).limited]).toContain("pc/l1");
    // Reset, and its continue is due any moment.
    m.says("pc", "observatory://health", health("l1", { continue: cont({ resetAt: Date.now() - 1, at: Date.now() + MIN }) }));
    await settle();
    expect(word("l1")).toBe("Limit reached");
    m.world("pc", [{ ...a, status_changed_at: Date.now() }]);
    m.says("pc", "observatory://health", health("l1", { limit: null, continue: cont({ state: "sent", sentAt: Date.now() }) }));
    await settle();
    expect(word("l1")).toBe("Working");
  });

  it("needs you after the reset when nothing continues it", async () => {
    const { m } = await open("l2", stopped, text);
    m.says("pc", "observatory://health", health("l2", { continue: cont({ state: "skipped", resetAt: Date.now() - 1 }) }));
    await settle();
    expect(word("l2")).toBe("Needs you");
    expect([...stopsIn(useStops()).waits]).toContain("pc/l2");
  });

  it("is said by an older machine's continue alone", async () => {
    const { m } = await open("l3", stopped, text);
    m.says("pc", "observatory://health", health("l3", { limit: undefined, continue: cont({}) }));
    await settle();
    expect(useStanding("pc", now("l3"))).toBe("limit");
  });

  it("gives way to a question another thread of the same work asks", async () => {
    const { m, a } = await open("w1");
    const other = agent("w2", "w1", stopped);
    m.world("pc", [a, other]);
    m.says("pc", "observatory://health", health("w2", {}));
    await until(m, () => listed("w1"));
    expect(useLoudest("pc", [now("w2"), now("w1")])).toMatchObject({ standing: "needs", thread: { id: "w1" } });
  });
});
