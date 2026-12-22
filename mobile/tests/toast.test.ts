import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Outside a component the hook reads the store's snapshot.
vi.mock("react", () => ({ useSyncExternalStore: (_sub: unknown, get: () => unknown) => get() }));

// The module keeps one toast at a time: a fresh copy per test.
async function fresh() {
  vi.resetModules();
  const m = await import("@/nebula/toast");
  return { ...m, shown: () => m.useToast()?.text ?? null };
}
const open = { label: "Open", run: () => {} };

describe("toasts", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a toast with an action stays at least 10 s, and three times that with a screen reader on", async () => {
    const m = await fresh();
    m.toast("Started agent-3 in garden", 6_000, false, open);
    vi.advanceTimersByTime(9_900);
    expect(m.shown()).toBe("Started agent-3 in garden");
    vi.advanceTimersByTime(200);
    expect(m.shown()).toBe(null);
    m.setScreenReader(true);
    m.toast("Didn't start in garden: no answer in 8 s", 6_000, false, { label: "Edit", run: () => {} });
    vi.advanceTimersByTime(29_900);
    expect(m.shown()).toBe("Didn't start in garden: no answer in 8 s");
    vi.advanceTimersByTime(200);
    expect(m.shown()).toBe(null);
  });

  it("a plain toast over an action toast doesn't drop it: it comes back after, for the time it had left", async () => {
    const m = await fresh();
    m.toast("Started agent-3 in garden", 6_000, false, open);
    vi.advanceTimersByTime(2_000);
    m.toast("Archived agent-2");
    expect(m.shown()).toBe("Archived agent-2");
    vi.advanceTimersByTime(2_400);
    expect(m.shown()).toBe("Started agent-3 in garden");
    // It had 8 s left.
    vi.advanceTimersByTime(7_900);
    expect(m.shown()).toBe("Started agent-3 in garden");
    vi.advanceTimersByTime(200);
    expect(m.shown()).toBe(null);
  });

  it("a failed Start's Edit waits out a toast with an action, and one that isn't kept goes", async () => {
    const m = await fresh();
    const edit = (label = "Edit") => ({ label, run: () => {}, keep: true });
    m.toast("Didn't start in garden", 6_000, false, edit());
    m.toast("Started agent-3 in shop", 6_000, false, open);
    expect(m.shown()).toBe("Started agent-3 in shop");
    vi.advanceTimersByTime(10_100);
    expect(m.shown()).toBe("Didn't start in garden");
    // Two that failed: each has its turn, the last covered first.
    m.toast("Didn't start in blog", 6_000, false, edit());
    m.toast("Started agent-4 in shop", 6_000, false, open);
    m.toast("Started agent-5 in shop", 6_000, false, open);
    m.dismissToast();
    expect(m.shown()).toBe("Didn't start in blog");
    m.dismissToast();
    expect(m.shown()).toBe("Didn't start in garden");
    m.dismissToast();
    expect(m.shown()).toBe(null);
  });

  it("a plain toast replaces a plain one, and a tapped action puts its toast away", async () => {
    const m = await fresh();
    m.toast("Archived agent-2");
    m.toast("Copied the link");
    expect(m.shown()).toBe("Copied the link");
    vi.advanceTimersByTime(2_500);
    expect(m.shown()).toBe(null);
    m.toast("Started agent-3 in garden", 6_000, false, open);
    m.dismissToast();
    expect(m.shown()).toBe(null);
    vi.advanceTimersByTime(20_000);
    expect(m.shown()).toBe(null);
  });
});

describe("toasts with VoiceOver (round 3 review)", () => {
  it("what's said for a toast names its action, since iOS doesn't read a live region out", async () => {
    const m = await fresh();
    expect(m.spoken({ text: "Didn't start in garden: no answer in 8 s", action: { label: "Edit", run: () => {} } })).toBe("Didn't start in garden: no answer in 8 s. Edit");
    expect(m.spoken({ text: "Archived agent-2" })).toBe("Archived agent-2");
  });

  it("is queued after what VoiceOver is saying (the control just tapped), where React Native can, else said as before (final review)", async () => {
    const m = await fresh();
    const plain = vi.fn();
    const queued = vi.fn();
    m.queuedSpeaker({ announceForAccessibility: plain, announceForAccessibilityWithOptions: queued })("Sending 1 B in 10 seconds. Undo is on the card.");
    expect(queued).toHaveBeenCalledWith("Sending 1 B in 10 seconds. Undo is on the card.", { queue: true });
    expect(plain).not.toHaveBeenCalled();
    m.queuedSpeaker({ announceForAccessibility: plain })("Archived agent-2");
    expect(plain).toHaveBeenCalledWith("Archived agent-2");
  });
});
