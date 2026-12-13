import { afterEach, describe, expect, it, vi } from "vitest";

// The Decisions list's module, with React Native's AppState and storage
// stood in for: what putting a card away and the app going to the
// background do to an answer held with Undo (Decisions round 2).
const appState = vi.hoisted(() => ({ listeners: [] as ((s: string) => void)[] }));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: (_: string, f: (s: string) => void) => (appState.listeners.push(f), { remove() {} }) },
  Platform: { OS: "web", select: (o: Record<string, unknown>) => o.web ?? o.default },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} } }));
vi.mock("@/nebula/client", () => ({ conn: () => ({}), refreshHost: async () => {} }));

import { readCard } from "@shared/nebula/replycard";
import { waitingFrom, type Decision } from "@shared/nebula/waiting";
import { putAway, putAwayAll } from "@/nebula/decisions";
import { laterOf, sendLater, undoLater, UNDO_MS } from "@/nebula/laterSend";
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

  it("goes at once when the app goes to the background", () => {
    vi.useFakeTimers();
    const go = vi.fn();
    sendLater("pc/a:3", "1 B", go);
    for (const f of appState.listeners) f("background");
    expect(go).toHaveBeenCalledTimes(1);
    expect(laterOf("pc/a:3")).toBeNull();
  });
});
