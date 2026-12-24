import { beforeEach, describe, expect, it, vi } from "vitest";

// The number on the app's icon over the real connections to fake machines:
// the same as the Decisions tab's badge, on both machines, and what each is
// told of the other for while the app is closed.
const appState = vi.hoisted(() => ({ listeners: [] as ((s: string) => void)[] }));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: (_: string, f: (s: string) => void) => (appState.listeners.push(f), { remove() {} }) },
  Platform: { OS: "web", select: (o: Record<string, unknown>) => o.web ?? o.default },
}));
vi.mock("@react-native-async-storage/async-storage", () => {
  const disk = new Map<string, string>();
  return { default: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => void disk.set(k, v), removeItem: async (k: string) => void disk.delete(k) } };
});
vi.mock("react", () => ({ createContext: () => null, useContext: () => null, useCallback: (f: unknown) => f, useRef: (v: unknown) => ({ current: v }), useSyncExternalStore: (sub: (f: () => void) => void, get: () => unknown) => (sub(() => {}), get()), useMemo: (f: () => unknown) => f() }));

import { onWaitingNow, putAway, useDecisions, useWaitingNow, waitingNow } from "@/nebula/decisions";
import { getApp } from "@/nebula/store";
import { AGAIN_MS, IconNumber, type IconSays } from "@/push/icon";
import type { Agent } from "@shared/nebula/types";
import { agent } from "./fixtures";
import { machines, said } from "./hostSim";

const HOUR = 3600_000;
const CARD = "**Ship it**\n\n**Needs you**\n1. Ship?  A today · B Monday (recommended)\n\n**🟠 Keep open: waiting on you**";
const app = (s: string) => appState.listeners.forEach((f) => f(s));

let shown: number[] = [];
let told: Record<string, IconSays> = {};
let fails = false;
let tells = 0;
let clock = 1_000;
const icon = new IconNumber({
  waiting: waitingNow,
  hosts: () => getApp().hosts.map((h) => h.id),
  show: async (n) => void shown.push(n),
  now: () => clock,
  tell: async (id, says) => {
    tells++;
    if (fails) throw new Error("no");
    told[id] = says;
  },
});
onWaitingNow(() => icon.look());

type Sim = ReturnType<typeof machines>;
/** The machines answer their reads and what's put away there until `ok`. */
async function until(m: Sim, ids: string[], ok: () => boolean) {
  const t0 = Date.now();
  while (!ok()) {
    if (Date.now() - t0 > 3_000) throw new Error(`timed out: ${JSON.stringify({ shown, told, list: useDecisions().list.map((d) => d.id) })}`);
    for (const id of ids) {
      await m.answer(id);
      await m.respond(id, "decisions_put_away", (a) => void (away[id] = [...(away[id] ?? []), ...(a.keys as string[])]));
      await m.respond(id, "decisions_away", () => away[id] ?? []);
    }
    await new Promise((r) => setTimeout(r, 30));
  }
}
let away: Record<string, string[]> = {};

const at = (ago: number) => ({ status_changed_at: Date.now() - ago });
const asks = (m: Sim, id: string, ago = HOUR): Agent => (m.transcript(id, [said(2, "go", "you"), said(3, CARD, "claude")]), agent(id, "w1", at(ago)));
const stopped = (id: string, ago = HOUR) => agent(id, "w1", { status: "needs_feedback", ...at(ago) });

beforeEach(() => {
  icon.setFront(false);
  icon.setFront(true);
  [shown, told, away, fails, tells] = [[], {}, {}, false, 0];
});

describe("the number on the app's icon", () => {
  it("is the tab's badge: prompts and cards on both machines, not the Older ones; each machine hears of the other's", async () => {
    const m = machines("pc", "mac");
    const card = asks(m, "sum-1");
    await m.up("pc", [card, asks(m, "sum-old", 4 * HOUR), stopped("sum-2", 9 * HOUR)]);
    await until(m, ["pc"], () => useDecisions().list.length === 3);
    // The Mac isn't in yet: a number now would leave it out.
    expect(shown).toEqual([]);
    await m.up("mac", [stopped("sum-3")]);
    await until(m, ["pc", "mac"], () => shown.at(-1) === 3);
    expect(shown).toEqual([3]);
    expect(useWaitingNow()).toBe(3);
    expect(told.pc).toEqual({ shown: 3, elsewhere: [0] });
    expect(told.mac).toEqual({ shown: 3, elsewhere: [0, card.status_changed_at + 3 * HOUR + 1] });
  });

  it("drops when a decision is put away here, put away on the Mac, or answered on the Mac", async () => {
    const m = machines("pc");
    const later = agent("drop-2", "w1", at(HOUR));
    // Its latest reply asks nothing new, but keeps an earlier one open.
    m.transcript("drop-2", [said(2, "go", "you"), said(3, CARD, "claude"), said(4, "and the tests?", "you"), said(5, "They pass.\n\n**🟠 Keep open: the question above**", "claude")]);
    const third = stopped("drop-3");
    await m.up("pc", [asks(m, "drop-1"), later, third]);
    await until(m, ["pc"], () => shown.at(-1) === 3);

    putAway(useDecisions().list.find((d) => d.agent.id === "drop-1")!);
    await until(m, ["pc"], () => shown.at(-1) === 2 && !m.unanswered("pc").length);
    expect(m.asked("pc", "decisions_put_away").map((x) => x.args)).toEqual([{ keys: ["drop-1:3"], back: false }]);

    away.pc.push("drop-2:3");
    m.says("pc", "observatory://decisions-away", ["drop-1:3", "drop-2:3"]);
    await until(m, ["pc"], () => shown.at(-1) === 1);

    m.world("pc", [later, { ...third, status: "running", ...at(0) }]);
    await until(m, ["pc"], () => shown.at(-1) === 0);
    expect(told.pc).toEqual({ shown: 0, elsewhere: [] });
  });

  it("doesn't fall to nothing as the app goes away or comes back, before the machines are in again", async () => {
    const m = machines("pc");
    const a = stopped("back-1");
    await m.up("pc", [a]);
    await until(m, ["pc"], () => shown.at(-1) === 1);
    app("background");
    icon.setFront(false);
    m.drop("pc");
    app("active");
    icon.setFront(true);
    await new Promise((r) => setTimeout(r, 500));
    expect(shown).toEqual([1]);
    await m.back("pc", [a, stopped("back-2")]);
    await until(m, ["pc"], () => shown.at(-1) === 2);
    expect(shown).toEqual([1, 2]);
  });

  it("a machine that can't be told is told again after a while, not at every change in the app", async () => {
    const m = machines("pc");
    fails = true;
    await m.up("pc", [stopped("tell-1")]);
    await until(m, ["pc"], () => shown.at(-1) === 1);
    await new Promise((r) => setTimeout(r, 0));
    const before = tells;
    fails = false;
    icon.look();
    icon.look();
    expect(tells).toBe(before);
    clock += AGAIN_MS;
    icon.look();
    icon.look();
    expect(tells).toBe(before + 1);
    expect(told.pc).toEqual({ shown: 1, elsewhere: [] });
  });
});
