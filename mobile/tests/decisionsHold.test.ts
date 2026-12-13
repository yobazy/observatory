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
import { BACK_MS, laterOf, sendLater, undoLater, UNDO_MS, wasUnsent } from "@/nebula/laterSend";
import { clearTaps, setTaps, tapsOf } from "@/nebula/cardPicks";
import { agent } from "./fixtures";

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

  it("waits while the app is in the background, is kept for its card, and counts down again once back (and its machine with it) with at least BACK_MS (round 3)", async () => {
    vi.useFakeTimers();
    const go = vi.fn();
    sendLater("pc/a:3", "1 B", go, UNDO_MS, Date.now(), undefined, { key: "pc/a", n: 3, picks: { 1: "B" } });
    vi.advanceTimersByTime(UNDO_MS - 1_000);
    for (const f of appState.listeners) f("background");
    vi.advanceTimersByTime(10 * 60_000);
    expect(go).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(JSON.parse(disk.get(HELD_KEY)!)).toEqual([{ id: "pc/a:3", key: "pc/a", n: 3, picks: { 1: "B" } }]);
    for (const f of appState.listeners) f("active");
    // Its machine isn't back (no sockets here): it waits for it, then goes on anyway.
    vi.advanceTimersByTime(BACK_WAIT_MS - 500);
    expect(go).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(laterOf("pc/a:3")!.at - Date.now()).toBe(BACK_MS);
    vi.advanceTimersByTime(BACK_MS);
    expect(go).toHaveBeenCalledTimes(1);
    await Promise.resolve();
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
