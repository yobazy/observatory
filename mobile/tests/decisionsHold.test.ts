import { afterEach, describe, expect, it, vi } from "vitest";

// The Decisions list's module, with React Native's AppState and storage
// stood in for: what putting a card away and the app going to the
// background do to an answer held with Undo (Decisions round 2).
const appState = vi.hoisted(() => ({ listeners: [] as ((s: string) => void)[] }));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: (_: string, f: (s: string) => void) => (appState.listeners.push(f), { remove() {} }) },
  Platform: { OS: "web", select: (o: Record<string, unknown>) => o.web ?? o.default },
}));
const disk = vi.hoisted(() => new Map<string, string>());
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => void disk.set(k, v), removeItem: async (k: string) => void disk.delete(k) },
}));
vi.mock("@/nebula/client", () => ({ conn: () => ({}), refreshHost: async () => {} }));

import { readCard } from "@shared/nebula/replycard";
import { waitingFrom, type Decision } from "@shared/nebula/waiting";
import { BACK_WAIT_MS, HELD_KEY, loadUnsent, putAway, putAwayAll } from "@/nebula/decisions";
import { laterOf, sendLater, undoLater, UNDO_MS, UNDO_READER_MS, wasUnsent } from "@/nebula/laterSend";
import { clearTaps, setTaps, tapsOf } from "@/nebula/cardPicks";
import { agent } from "./fixtures";

/** Let the phone's storage writes, chained on promises, run. */
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

const one = (id: string): Decision => {
  const a = agent(id, "w1");
  const w = waitingFrom(a, [{ n: 3, kind: "claude", text: "**Needs you**\n1. Ship?  A today · B Monday (recommended)" }])!;
  return { hostId: "pc", hostName: "pc", key: `pc/${id}`, agent: a, project: null, id: `pc/${id}:3`, w } as unknown as Decision;
};

describe("an answer held with Undo", () => {
  afterEach(() => {
    for (const id of ["pc/a:3", "pc/b:3", "pc/c:3"]) undoLater(id);
    vi.useRealTimers();
  });

  it("doesn't go once its card is put away, by a swipe, ⋯ or Put away older", () => {
    vi.useFakeTimers();
    expect(readCard("**Needs you**\n1. Ship?  A today · B Monday").asks).toHaveLength(1);
    const go = vi.fn();
    sendLater("pc/a:3", "1 B", go);
    sendLater("pc/b:3", "1 B", go);
    sendLater("pc/c:3", "1 B", go);
    putAway(one("a"));
    putAwayAll([one("b")]);
    vi.advanceTimersByTime(UNDO_MS);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("is kept on the phone as soon as it's held and while the app is only inactive (the app switcher, where it may be killed), pauses in the background, and with its machine not back within BACK_WAIT_MS goes back on its card as Not sent, never sent (final review)", async () => {
    vi.useFakeTimers();
    // The app reads the last run's copy first, at start.
    await loadUnsent();
    const go = vi.fn();
    clearTaps("pc/a");
    setTaps("pc/a", 3, { 1: "B" });
    sendLater("pc/a:3", "1 B", go, UNDO_MS, Date.now(), undefined, { key: "pc/a", n: 3, picks: { 1: "B" } });
    await flush();
    expect(JSON.parse(disk.get(HELD_KEY)!)).toEqual([{ id: "pc/a:3", key: "pc/a", n: 3, picks: { 1: "B" } }]);
    vi.advanceTimersByTime(UNDO_MS - 1_000);
    for (const f of appState.listeners) f("inactive");
    await flush();
    expect(disk.has(HELD_KEY)).toBe(true);
    for (const f of appState.listeners) f("background");
    // Paused: its row has the second it had left, not a bar run out.
    expect(laterOf("pc/a:3")).toEqual({ label: "1 B", at: Date.now() + 1_000, paused: true });
    vi.advanceTimersByTime(10 * 60_000);
    expect(go).not.toHaveBeenCalled();
    for (const f of appState.listeners) f("active");
    // Its machine isn't back (no sockets here): it waits for it, then stays unsent.
    vi.advanceTimersByTime(BACK_WAIT_MS - 500);
    expect(laterOf("pc/a:3")?.paused).toBe(true);
    vi.advanceTimersByTime(500);
    expect(laterOf("pc/a:3")).toBeNull();
    expect(tapsOf("pc/a")).toEqual({ n: 3, picks: { 1: "B" } });
    expect(wasUnsent("pc/a:3")).toBe(true);
    vi.advanceTimersByTime(UNDO_READER_MS * 2);
    expect(go).not.toHaveBeenCalled();
    await flush();
    expect(disk.has(HELD_KEY)).toBe(false);
  });

  it("once it goes, or is undone, the phone's copy goes with it", async () => {
    vi.useFakeTimers();
    await loadUnsent();
    sendLater("pc/b:3", "1 B", () => {}, UNDO_MS, Date.now(), undefined, { key: "pc/b", n: 3, picks: { 1: "B" } });
    sendLater("pc/c:3", "1 A", () => {}, UNDO_MS, Date.now(), undefined, { key: "pc/c", n: 3, picks: { 1: "A" } });
    await flush();
    expect(JSON.parse(disk.get(HELD_KEY)!).map((k: { id: string }) => k.id)).toEqual(["pc/b:3", "pc/c:3"]);
    undoLater("pc/b:3");
    await flush();
    expect(JSON.parse(disk.get(HELD_KEY)!).map((k: { id: string }) => k.id)).toEqual(["pc/c:3"]);
    vi.advanceTimersByTime(UNDO_MS);
    await flush();
    expect(disk.has(HELD_KEY)).toBe(false);
  });

  it("closed while it waited, the app comes back with the picks on the card, Not sent, never sent by itself", async () => {
    disk.set(HELD_KEY, JSON.stringify([{ id: "pc/b:3", key: "pc/b", n: 3, picks: { 1: "B" } }]));
    clearTaps("pc/b");
    await loadUnsent();
    expect(tapsOf("pc/b")).toEqual({ n: 3, picks: { 1: "B" } });
    expect(wasUnsent("pc/b:3")).toBe(true);
    expect(laterOf("pc/b:3")).toBeNull();
    expect(disk.has(HELD_KEY)).toBe(false);
    // Picks tapped since aren't overwritten; an unreadable list is nothing.
    setTaps("pc/c", 3, { 1: "A" });
    disk.set(HELD_KEY, JSON.stringify([{ id: "pc/c:3", key: "pc/c", n: 3, picks: { 1: "B" } }]));
    await loadUnsent();
    expect(tapsOf("pc/c")).toEqual({ n: 3, picks: { 1: "A" } });
    disk.set(HELD_KEY, "{not json");
    await expect(loadUnsent()).resolves.toBeUndefined();
  });
});
