// S106: a reply arrives in steps in the iPhone app's thread. The thread's
// conversation (ThreadChat, what thread/[id] draws) under react-test-renderer,
// fed one thread state after another: Seen, the pill's words in order, the
// reply landing, and the light tap once. React Native doesn't load under
// Node, so its parts are stood in for: Views and Texts as plain elements, a
// FlatList that draws its rows, and an Animated that runs each timing to its
// end at once and keeps what it was asked to move, to read back. S111: the
// same steps on the shared numbers (@shared/nebula/motion): Seen a moment
// after the send, the pill's words one at a time with its width springing,
// and the waiting bubble widening into the reply as its text sweeps in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MORPH_MS, SEEN_DELAY_MS, SWEEP_MS, WIDEN_MS, WORD_STEP_MS } from "@shared/nebula/motion";
import { createElement } from "react";
import { act, create, type ReactTestRenderer, type ReactTestRendererJSON } from "react-test-renderer";
import type { Entry, TStep } from "@shared/nebula/transcript";
import type { OutItem } from "@/nebula/outbox";
import { followArrival } from "@/nebula/useArrival";
import { agent as agentOf } from "./fixtures";

const m = vi.hoisted(() => ({
  still: false,
  taps: 0,
  loops: 0,
  app: "active",
  timings: [] as { duration?: number; delay?: number; toValue: number; useNativeDriver?: boolean }[],
  springs: [] as { toValue: number; stiffness?: number; damping?: number; mass?: number }[],
}));

vi.mock("react-native", async () => {
  const React = await import("react");
  const h = React.createElement;
  const host = (name: string) => (props: Record<string, unknown>) => h(name, props, props.children as never);
  class Value {
    constructor(public v: number) {}
    setValue(v: number) {
      this.v = v;
    }
    interpolate(config: { inputRange: number[]; outputRange: (number | string)[] }) {
      return { interpolated: config };
    }
    stopAnimation() {}
  }
  const run = (v: Value, to: number) => ({
    start(done?: (r: { finished: boolean }) => void) {
      v.setValue(to);
      done?.({ finished: true });
    },
    stop() {},
  });
  const ease = (x: number) => x;
  return {
    // theme.ts reads the system appearance at launch: none here.
    Appearance: { getColorScheme: () => null },
    View: host("View"),
    Text: host("Text"),
    Pressable: host("Pressable"),
    FlatList: ({ data, renderItem, ListHeaderComponent, ListEmptyComponent }: Record<string, never>) =>
      h(
        "FlatList",
        null,
        ...(data as unknown[]).map((item, index) => h("Row", { key: index }, (renderItem as (r: unknown) => never)({ item, index }))),
        (data as unknown[]).length ? null : ListEmptyComponent,
        ListHeaderComponent,
      ),
    Animated: {
      View: host("Animated.View"),
      Text: host("Animated.Text"),
      Value,
      timing: (v: Value, c: { toValue: number; duration?: number; delay?: number }) => {
        m.timings.push(c);
        return run(v, c.toValue);
      },
      spring: (v: Value, c: { toValue: number }) => {
        m.springs.push(c);
        return run(v, c.toValue);
      },
      parallel: (all: { start(done?: (r: { finished: boolean }) => void): void }[]) => ({
        start(done?: (r: { finished: boolean }) => void) {
          all.forEach((a) => a.start());
          done?.({ finished: true });
        },
        stop() {},
      }),
      delay: () => ({ start() {}, stop() {} }),
      sequence: () => ({ start() {}, stop() {} }),
      loop: () => ({
        start() {
          m.loops++;
        },
        stop() {},
      }),
    },
    Easing: { bezier: () => ease, out: () => ease, in: () => ease, inOut: () => ease, quad: ease, sin: ease, cubic: ease },
    Dimensions: { get: () => ({ width: 390, height: 844 }) },
    StyleSheet: { create: <T>(s: T) => s, hairlineWidth: 0.5, flatten: (s: unknown) => s },
    Platform: { OS: "ios", select: (o: Record<string, unknown>) => o.ios ?? o.default },
    AppState: {
      get currentState() {
        return m.app;
      },
    },
  };
});
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { router: { push: () => {} }, useFocusEffect: (f: () => void | (() => void)) => useEffect(f, [f]), useLocalSearchParams: () => ({}) };
});
vi.mock("@/nebula/threadState", () => ({ useThreadWord: (_: string, a: { status: string }) => (a.status === "finished" ? "Done" : a.status) }));
vi.mock("@/lib/haptics", () => ({ haptic: { tap: () => {}, press: () => m.taps++, heavy: () => {}, ok: () => {}, warn: () => {} } }));
vi.mock("@/lib/motion", () => ({ native: false, useReduceMotion: () => m.still, layoutNext: () => {} }));
vi.mock("@/metrics/track", () => ({ track: () => {} }));
vi.mock("@/components/Health", () => ({ AutoContinueCard: () => null, IdleDivider: () => null }));
vi.mock("@/components/Motion", () => ({ Skeleton: () => null, Veil: () => null }));
vi.mock("@/components/Entry", async () => {
  const { createElement: h } = await import("react");
  return { EntryView: ({ e }: { e: Entry }) => h("Text", null, e.kind === "steps" ? "[steps]" : e.text) };
});
vi.mock("@/components/Outgoing", async () => {
  const { createElement: h } = await import("react");
  return { OutBubble: ({ item }: { item: OutItem }) => h("Text", null, item.text) };
});
vi.mock("@/components/ReplyEntry", async () => {
  const { createElement: h } = await import("react");
  // The reader's bubble as ReplyEntry draws it: growing out of the dots when it's just in.
  const { GrowBubble } = await import("@/components/Waiting");
  return {
    ReplyEntry: ({ e, grow }: { e: Entry; grow?: { width: number; height: number } }) => (grow ? h(GrowBubble, { from: grow, children: h("Text", null, e.text) }) : h("Text", null, e.text)),
    typeInto: () => () => {},
  };
});

const { ThreadChat } = await import("@/components/ThreadChat");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const T0 = 1_765_000_000; // seconds
const you = (n: number, text: string): Entry => ({ n, kind: "you", text, at: T0 + n, steps: [] });
const said = (n: number, text: string): Entry => ({ n, kind: "claude", text, at: T0 + n, steps: [] });
const steps = (n: number, s: TStep[]): Entry => ({ n, kind: "steps", text: "", at: T0 + n, steps: s });
const read = (ok: boolean | null): TStep => ({ tool: "Read", target: "/r/storefront/src/retry.ts", ok });
const outItem = (state: OutItem["state"]): OutItem => ({
  id: "o1",
  hostId: "pc",
  agentId: "a1",
  text: "Fix the flaky retry test",
  draft: "Fix the flaky retry test",
  box: null,
  after: 1,
  card: null,
  label: null,
  policy: "now",
  state,
  step: state === "sending" ? "type" : null,
  typed: state === "sent",
  unsure: null,
  error: null,
  // Sent a second ago, so Seen is due (S111 holds it SEEN_DELAY_MS).
  at: Date.now() - 1_000,
  since: Date.now(),
  checked: 0,
  sentAt: state === "sent" ? Date.now() : null,
  via: "reader",
  attach: [], parcel: null, away: false, fids: [],
});

interface State {
  status: "finished" | "running";
  entries: Entry[];
  out: OutItem[];
}

const before = [you(0, "Start on the storefront"), said(1, "Ready.")];
/** You send; the thread takes it, reads a file, thinks, and replies. */
const sequence: State[] = [
  { status: "finished", entries: before, out: [outItem("sending")] },
  { status: "running", entries: before, out: [outItem("sent")] },
  { status: "running", entries: [...before, you(2, "Fix the flaky retry test")], out: [] },
  { status: "running", entries: [...before, you(2, "Fix the flaky retry test"), steps(3, [read(null)])], out: [] },
  { status: "running", entries: [...before, you(2, "Fix the flaky retry test"), steps(3, [read(true)])], out: [] },
  { status: "finished", entries: [...before, you(2, "Fix the flaky retry test"), steps(3, [read(true)]), said(4, "Fixed: the retry waited on the wall clock.")], out: [] },
  // The next poll: nothing new.
  { status: "finished", entries: [...before, you(2, "Fix the flaky retry test"), steps(3, [read(true)]), said(4, "Fixed: the retry waited on the wall clock.")], out: [] },
];

function draw(r: ReactTestRenderer | null, s: State, at: number): ReactTestRenderer {
  const props = {
    hostId: "pc",
    agent: agentOf("a1", "w1", { status: s.status, status_changed_at: at }),
    transcript: { entries: s.entries, dropped: 0, turnEndedAt: null },
    out: s.out,
    cards: { live: null, card: null, answered: {}, said: {}, after: new Map() } as never,
    files: { byEntry: {} },
    tint: "#104247",
    hue: 176,
    live: null,
    onLiveSeen: () => {},
  };
  act(() => {
    if (r) r.update(createElement(ThreadChat, props));
    else r = create(createElement(ThreadChat, props));
  });
  return r!;
}

type Node = ReactTestRendererJSON | string;
const kids = (n: ReactTestRendererJSON): Node[] => n.children ?? [];
function walk(n: Node | Node[] | null, f: (n: ReactTestRendererJSON) => void) {
  if (!n || typeof n === "string") return;
  if (Array.isArray(n)) return n.forEach((x) => walk(x, f));
  f(n);
  kids(n).forEach((k) => walk(k, f));
}
const textOf = (n: Node): string => (typeof n === "string" ? n : kids(n).map(textOf).join(""));
/** Every line of text on screen, in order (not what's fading out, hidden from VoiceOver). */
function lines(r: ReactTestRenderer): string[] {
  const out: string[] = [];
  walk(r.toJSON(), (n) => {
    if (/Text$/.test(n.type) && !n.props.accessibilityElementsHidden && kids(n).every((k) => typeof k === "string")) out.push(textOf(n));
  });
  return out;
}
/** The pill's label on screen, its words joined (none when it isn't
 *  there; a label fading out as the next comes isn't counted). */
function pill(r: ReactTestRenderer): string[] {
  const out: string[] = [];
  walk(r.toJSON(), (n) => {
    if (n.props.testID !== "arrival-pill") return;
    walk(kids(n), (g) => {
      if (g.props.testID !== "pill-words") return;
      const words: string[] = [];
      walk(kids(g), (w) => void (w.type === "Animated.Text" && words.push(textOf(w))));
      out.push(words.join(" "));
    });
  });
  return out;
}
const has = (r: ReactTestRenderer, id: string) => r.root.findAll((n) => n.props.testID === id && typeof n.type === "string").length > 0;
/** What was asked to move up or down, by how far. */
function rises(r: ReactTestRenderer): (number | string)[][] {
  const out: (number | string)[][] = [];
  const styles = (s: unknown): unknown[] => (Array.isArray(s) ? s.flatMap(styles) : s ? [s] : []);
  walk(r.toJSON(), (n) => {
    for (const s of styles(n.props.style) as { transform?: Record<string, { interpolated?: { outputRange: (number | string)[] } }>[] }[])
      for (const t of s.transform ?? []) if (t.translateY?.interpolated) out.push(t.translateY.interpolated.outputRange);
  });
  return out;
}

beforeEach(() => {
  m.still = false;
  m.taps = 0;
  m.loops = 0;
  m.app = "active";
  m.timings = [];
  m.springs = [];
});
afterEach(() => vi.useRealTimers());

describe("S106: a sequence of thread states", () => {
  it("shows Seen, then the pill's words in order, then the reply, with the haptic called once", () => {
    let r: ReactTestRenderer | null = null;
    const words: string[] = [];
    const seen: boolean[] = [];
    sequence.forEach((s, i) => {
      r = draw(r, s, 1_000 + i);
      const w = pill(r);
      expect(w.length).toBeLessThanOrEqual(1);
      if (w[0] && words[words.length - 1] !== w[0]) words.push(w[0]);
      seen.push(lines(r).includes("Seen"));
      // Seen sits right under your message, never anywhere else.
      if (seen[i]) expect(lines(r).slice(lines(r).indexOf("Fix the flaky retry test"))[1]).toBe("Seen");
      if (i < 5) expect(lines(r)).not.toContain("Fixed: the retry waited on the wall clock.");
      if (i < 5) expect(m.taps).toBe(0);
    });
    // Sending: no Seen and no pill. Then the thread has it and works on it.
    expect(seen).toEqual([false, false, true, true, true, false, false]);
    expect(words).toEqual(["Getting ready", "Reading retry.ts", "Thinking"]);
    // Landed: the reply is there; Seen and the pill are gone; one tap.
    const end = r!;
    expect(lines(end)).toContain("Fixed: the retry waited on the wall clock.");
    expect(pill(end)).toEqual([]);
    expect(m.taps).toBe(1);
  });

  it("waits in a bubble of dots past Getting ready, which grows into the reply with its words just behind", () => {
    let r: ReactTestRenderer | null = null;
    const dots: boolean[] = [];
    sequence.slice(0, 6).forEach((s, i) => {
      r = draw(r, s, 1_000 + i);
      dots.push(has(r, "waiting-bubble"));
    });
    // Reading retry.ts and Thinking: the dots; Getting ready and landed: none.
    expect(dots).toEqual([false, false, false, true, true, false]);
    // The reply's bubble starts as the dots' and, once laid out, grows to its
    // own size by scale alone: nothing's width or height is animated.
    m.timings = [];
    const grow = r!.root.find((n) => n.props.testID === "reply-grow" && typeof n.type === "string");
    act(() => grow.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 260, height: 70 } } }));
    expect(m.timings.every((t) => t.toValue <= 1 && t.useNativeDriver === false)).toBe(true); // `native` is off here
    const runs = m.timings.map((t) => [t.toValue, t.duration]);
    expect(runs).toContainEqual([1, SWEEP_MS]);
    // The dots fade as it grows; its words follow.
    expect(runs).toContainEqual([0, WIDEN_MS]);
    expect(m.timings.filter((t) => (t.delay ?? 0) > 0)).toHaveLength(1);
    // Laid out again (its text changed): it doesn't grow twice.
    act(() => grow.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 260, height: 90 } } }));
    expect(m.timings).toHaveLength(6);
  });

  it("taps for none when the app isn't in front", () => {
    m.app = "background";
    let r: ReactTestRenderer | null = null;
    sequence.forEach((s, i) => (r = draw(r, s, 1_000 + i)));
    expect(lines(r!)).toContain("Fixed: the retry waited on the wall clock.");
    expect(m.taps).toBe(0);
  });

  it("taps for none when the thread was opened after its reply landed", () => {
    const r = draw(null, sequence[sequence.length - 1], 1_000);
    expect(lines(r)).toContain("Fixed: the retry waited on the wall clock.");
    expect(lines(r)).not.toContain("Seen");
    expect(m.taps).toBe(0);
  });
});

describe("S111: the shared timings", () => {
  it("holds Seen until SEEN_DELAY_MS after the send", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const just = { ...outItem("sent"), at: Date.now() };
    let r = draw(null, { status: "running", entries: [...before, you(2, "Fix the flaky retry test")], out: [just] }, 1_000);
    expect(lines(r)).not.toContain("Seen");
    act(() => void vi.advanceTimersByTime(SEEN_DELAY_MS - 50));
    r = draw(r, { status: "running", entries: [...before, you(2, "Fix the flaky retry test")], out: [just] }, 1_000);
    expect(lines(r)).not.toContain("Seen");
    act(() => void vi.advanceTimersByTime(60));
    expect(lines(r)).toContain("Seen");
  });

  it("brings the pill's words in WORD_STEP_MS apart, its width springing to fit them on the shared spring", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const r = draw(null, sequence[3], 1_000);
    expect(pill(r)).toEqual(["Reading retry.ts"]);
    const words = r.root.findAll((n) => (n.type as unknown) === "Animated.Text" && typeof n.props.onLayout === "function");
    expect(words.map((w) => textOf(w.props.children))).toEqual(["Reading", "retry.ts"]);
    // Each word fades in on the step after the one before.
    const delays = m.timings.filter((t) => t.toValue === 1 && t.duration === MORPH_MS && t.delay !== undefined).map((t) => t.delay);
    expect(delays).toEqual(expect.arrayContaining([0, WORD_STEP_MS]));
    // Beside the dots there's no capsule to fit: its room is simply there.
    m.springs = [];
    const lay = (in_: ReactTestRenderer) => {
      const parts = in_.root.findAll((n) => (n.type as unknown) === "Animated.Text" && typeof n.props.onLayout === "function");
      const tail = in_.root.find((n) => n.props.testID === "pill-words" && typeof n.type !== "string").findAll((n) => (n.type as unknown) === "View" && typeof n.props.onLayout === "function")[0];
      act(() => {
        [...parts, tail].forEach((w, i) => w.props.onLayout({ nativeEvent: { layout: { x: [0, 60, 114][i], y: 0, width: [56, 50, 40][i], height: 17 } } }));
      });
    };
    lay(r);
    expect(JSON.stringify(r.toJSON())).toContain(`"width":${8 + 154}`);
    expect(m.springs).toEqual([]);
    // Laid out: the capsule fits them all and the time after them, ahead of
    // the words coming in (they sit 8 from the dot).
    const before = draw(null, sequence[2], 1_000);
    expect(pill(before)).toEqual(["Getting ready"]);
    m.springs = [];
    lay(before);
    // The first is there whole, fading in with the pill; from then on it springs.
    expect(m.springs).toEqual([]);
    expect(JSON.stringify(before.toJSON())).toContain(`"width":${8 + 154}`);
    lay(before);
    expect(new Set(m.springs.map((c) => c.toValue))).toEqual(new Set([8 + 154]));
    for (const c of m.springs) expect(c).toMatchObject({ stiffness: 256, damping: 32, mass: 1 });
  });
});

describe("S106: Reduce motion", () => {
  it("runs no translate animation and no pulse", () => {
    m.still = true;
    let r: ReactTestRenderer | null = null;
    const moved: (number | string)[][] = [];
    sequence.forEach((s, i) => {
      r = draw(r, s, 1_000 + i);
      moved.push(...rises(r));
    });
    // The same steps, as plain fades.
    expect(lines(r!)).toContain("Fixed: the retry waited on the wall clock.");
    expect(m.taps).toBe(1);
    expect(moved).toEqual([]);
    expect(m.loops).toBe(0);
    // S111: the words come at once, and nothing glides.
    expect(m.timings.filter((t) => t.delay === WORD_STEP_MS)).toEqual([]);
    expect(m.springs).toEqual([]);
  });

  it("moves and pulses with it off", () => {
    let r: ReactTestRenderer | null = null;
    const moved: (number | string)[][] = [];
    sequence.slice(0, 4).forEach((s, i) => {
      r = draw(r, s, 1_000 + i);
      moved.push(...rises(r));
    });
    // The pill's word rose 4px in; its dot breathes.
    expect(moved).toContainEqual([4, 0]);
    expect(m.loops).toBeGreaterThan(0);
  });
});

it.each(["failed", "held", "sending"] as const)("stops following a removed %s message", (state) => {
  const { sent } = followArrival(before, "finished", null, outItem(state));
  const removed = followArrival(before, "finished", sent, undefined);
  expect(removed.sent).toBeNull();
  expect(removed.arrival.phase).toBe("idle");
});
