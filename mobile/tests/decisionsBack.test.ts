import { afterEach, describe, expect, it, vi } from "vitest";

// The Decisions list over the real connection to a fake machine, with React
// Native's AppState and storage stood in for: what an answer held with Undo
// does when the app comes back from the background (final review). It
// counts down again only once its machine is back and its card is listed;
// a card answered on the desktop meanwhile gets its picks back, Not sent.
const appState = vi.hoisted(() => ({ listeners: [] as ((s: string) => void)[] }));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: (_: string, f: (s: string) => void) => (appState.listeners.push(f), { remove() {} }) },
  Platform: { OS: "web", select: (o: Record<string, unknown>) => o.web ?? o.default },
}));
vi.mock("@react-native-async-storage/async-storage", () => {
  const disk = new Map<string, string>();
  return { default: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => void disk.set(k, v), removeItem: async (k: string) => void disk.delete(k) } };
});
// Outside a component a store's hook subscribes (which starts the list) and reads.
vi.mock("react", () => ({ createContext: () => null, useContext: () => null, useCallback: (f: unknown) => f, useRef: (v: unknown) => ({ current: v }), useSyncExternalStore: (sub: (f: () => void) => void, get: () => unknown) => (sub(() => {}), get()), useMemo: (f: () => unknown) => f() }));

import { useDecisions } from "@/nebula/decisions";
import { BACK_MS, laterOf, sendLater, undoLater, UNDO_MS, UNDO_READER_MS, wasUnsent } from "@/nebula/laterSend";
import { noteCardSent, setTaps, tapsOf } from "@/nebula/cardPicks";
import { sayWent, wentAway } from "@/nebula/answersAway";
import { putAway } from "@/nebula/beforeAway";
import { replyDeliver } from "@/nebula/outbox";
import { setScreenReader, setSpeaker } from "@/nebula/toast";
import type { Agent } from "@shared/nebula/types";
import { agent } from "./fixtures";
import { machines, said } from "./hostSim";

const CARD = "**Ship it**\n\n**Needs you**\n1. Ship?  A today · B Monday (recommended)\n\n**🟠 Keep open: waiting on you**";
const app = (s: string) => appState.listeners.forEach((f) => f(s));

/** Real time passes (the list's reads and its 250 ms look at what's held),
 *  the machine answering its reads, until `ok`. */
async function until(m: ReturnType<typeof machines>, ok: () => boolean, ms = 3_000) {
  const t0 = Date.now();
  while (!ok()) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await m.answer("pc");
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** pc with one finished thread whose card asks you, listed. */
async function listed(id: string) {
  const a = agent(id, "w1", { status_changed_at: Date.now() - 60_000 });
  const m = machines("pc");
  m.transcript(id, [said(2, "ship it", "you"), said(3, CARD, "claude")]);
  await m.up("pc", [a]);
  await until(m, () => useDecisions().list.some((d) => d.id === `pc/${id}:3`));
  return { m, a };
}

/** Held with Undo, pc out of reach, then the app away: it can't go. */
function holdAndLeave(m: ReturnType<typeof machines>, id: string, go: () => void) {
  setTaps(`pc/${id}`, 3, { 1: "B" });
  sendLater(`pc/${id}:3`, "1 B", go, UNDO_MS, Date.now(), undefined, { key: `pc/${id}`, n: 3, picks: { 1: "B" } });
  m.drop("pc");
  app("background");
}

describe("an answer held as the phone is put away", () => {
  it("goes then, once, when its machine is there", async () => {
    const { m } = await listed("away-1");
    const go = vi.fn();
    const id = "pc/away-1:3";
    sendLater(id, "1 B", go, UNDO_MS, Date.now(), undefined, { key: "pc/away-1", n: 3, picks: { 1: "B" } });
    app("inactive");
    expect(go).not.toHaveBeenCalled();
    app("background");
    expect(go).toHaveBeenCalledTimes(1);
    expect(laterOf(id)).toBeNull();
    app("active");
    await m.answer("pc");
    expect(go).toHaveBeenCalledTimes(1);
    expect(wasUnsent(id)).toBe(false);
  });

  it("doesn't go if it was undone, and the sockets stay for a reply it became", async () => {
    const { m, a } = await listed("away-2");
    const go = vi.fn();
    sendLater("pc/away-2:3", "1 B", go, UNDO_MS, Date.now(), undefined, { key: "pc/away-2", n: 3, picks: { 1: "B" } });
    undoLater("pc/away-2:3");
    app("background");
    expect(go).not.toHaveBeenCalled();
    app("active");
    sendLater("pc/away-2:3", "1 B", () => void replyDeliver("pc", a)("1 B", { after: -1 }), UNDO_MS, Date.now(), undefined, { key: "pc/away-2", n: 3, picks: { 1: "B" } });
    const close = vi.fn();
    putAway(close);
    expect(close).not.toHaveBeenCalled();
    await until(m, () => close.mock.calls.length > 0);
    expect(m.typed("pc").at(-1)).toEqual(["away-2", "\r"]);
  });
});

describe("back after an answer went as the phone was put away", () => {
  it("says what went and where, once; nothing for one that didn't", () => {
    const k = { id: "pc/w:3", key: "pc/w", n: 3, picks: { 1: "B" } };
    noteCardSent("pc/w", { n: 3, picks: { 1: "B" } });
    wentAway(k, "1 B");
    wentAway({ ...k, id: "pc/no:3", key: "pc/no" }, "1 A");
    const open = vi.fn(() => () => {});
    sayWent(open);
    expect(open).toHaveBeenCalledWith("pc", "w");
    sayWent(open);
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe("an answer held when the app went away, back again", () => {
  afterEach(() => {
    setScreenReader(false);
    setSpeaker(null);
  });

  it("waits for its machine, then counts down again on its card, with a screen reader's time and said again", async () => {
    const { m, a } = await listed("back-1");
    const go = vi.fn();
    const told = vi.fn();
    setSpeaker(told);
    setScreenReader(true);
    holdAndLeave(m, "back-1", go);
    app("active");
    await new Promise((r) => setTimeout(r, 600));
    // pc isn't back: still paused, nothing sent, nothing undone.
    expect(laterOf("pc/back-1:3")?.paused).toBe(true);
    await m.back("pc", [a]);
    await until(m, () => !laterOf("pc/back-1:3")?.paused);
    expect(laterOf("pc/back-1:3")!.at - Date.now()).toBeGreaterThan(UNDO_READER_MS - 1_000);
    expect(told).toHaveBeenCalledWith("Sending 1 B in 10 seconds. Undo is on the card.");
    expect(go).not.toHaveBeenCalled();
    undoLater("pc/back-1:3");
  });

  it("without a screen reader it has at least BACK_MS", async () => {
    const { m, a } = await listed("back-2");
    holdAndLeave(m, "back-2", () => {});
    app("active");
    await m.back("pc", [a]);
    await until(m, () => !laterOf("pc/back-2:3")?.paused);
    const left = laterOf("pc/back-2:3")!.at - Date.now();
    expect(left).toBeGreaterThan(BACK_MS - 500);
    expect(left).toBeLessThanOrEqual(UNDO_MS);
    undoLater("pc/back-2:3");
  });

  it("answered on the desktop meanwhile, it never counts down: its picks stay on the thread's card, Not sent", async () => {
    const { m, a } = await listed("back-3");
    const go = vi.fn();
    holdAndLeave(m, "back-3", go);
    app("active");
    // On the desktop: answered, and the thread is at work again.
    const working: Agent = { ...a, status: "running", status_changed_at: Date.now() };
    await m.back("pc", [working]);
    await until(m, () => !laterOf("pc/back-3:3"));
    expect(wasUnsent("pc/back-3:3")).toBe(true);
    expect(tapsOf("pc/back-3")).toEqual({ n: 3, picks: { 1: "B" } });
    await new Promise((r) => setTimeout(r, UNDO_MS / 4));
    expect(go).not.toHaveBeenCalled();
  });

  it("held in the reader on a thread Decisions doesn't list (here over 14 days old), unchanged meanwhile: it counts down again", async () => {
    const old = agent("back-4", "w1", { status_changed_at: Date.now() - 20 * 86_400_000 });
    const m = machines("pc");
    await m.up("pc", [old]);
    useDecisions();
    holdAndLeave(m, "back-4", () => {});
    app("active");
    await m.back("pc", [old]);
    await until(m, () => !laterOf("pc/back-4:3")?.paused);
    expect(laterOf("pc/back-4:3")).not.toBeNull();
    expect(wasUnsent("pc/back-4:3")).toBe(false);
    undoLater("pc/back-4:3");
  });
});
