// A list ticked from the phone, over the real screen reading: what it shows
// ticked is what the terminal has, however the ticks went.
import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent } from "@shared/nebula/types";

const term = vi.hoisted(() => ({ on: false, drop: false }));
vi.mock("react-native", () => {
  const tag = (name: string) => (p: Record<string, unknown> & { children?: ReactNode }) => createElement(name, p, p.children);
  return { AppState: { currentState: "active" }, Pressable: tag("button"), ScrollView: tag("div"), Text: tag("span"), TextInput: tag("input"), View: tag("div"), StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 } };
});
vi.mock("expo-router", () => ({ router: { push() {} }, useIsFocused: () => true }));
vi.mock("@/nebula/client", () => ({
  errText: (e: Error) => e.message,
  conn: () => ({
    tailOutput: async () => {
      const lines = ["Which tabs should the phone keep?", "", `❯ ${term.on ? "☒" : "☐"} Chat`, "  ☐ Tasks", "  ☐ Other", "", "  Next", "↑/↓ to navigate · space to toggle · esc to cancel"];
      const data = new TextEncoder().encode(lines.join("\r\n"));
      return { end_seq: data.length, data };
    },
    sendInput: async (_: unknown, keys: string) => {
      if (keys === " " && !term.drop) term.on = !term.on;
    },
  }),
}));
vi.mock("@/nebula/routes", () => ({ terminalHref: () => "/" }));
vi.mock("@/nebula/toast", () => ({ toast() {}, announce() {} }));
vi.mock("@/lib/haptics", () => ({ haptic: { press() {}, ok() {}, warn() {}, tap() {} } }));
vi.mock("@/lib/motion", () => ({ layoutNext() {} }));
vi.mock("@/lib/keyboard", () => ({ useKeyboardUp: () => false }));
vi.mock("@/theme", () => ({ C: {}, LH: {}, MONO: "", R: {}, SLOP: {}, T: {}, TAP: 44 }));
vi.mock("@/components/TypeIn", () => ({ KeyRow: () => null, TypeIn: () => null }));
vi.mock("@/components/icons", () => ({ Glyph: () => null }));

import { AskPanel } from "@/components/AskPanel";
import { useTerminalAsk } from "@/nebula/useTerminalAsk";
import { agent } from "./fixtures";

function Host({ a }: { a: Agent }) {
  const { ask, fresh } = useTerminalAsk("pc", a);
  return ask ? createElement(AskPanel, { hostId: "pc", agent: a, ask, fresh }) : null;
}

let n = 0;
let view: ReactTestRenderer;
const row = () => view.root.findAll((x) => (x.type as unknown) === "button" && x.props.accessibilityState?.checked !== undefined)[0];
const shown = () => row().props.accessibilityState.checked;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const tap = () =>
  act(async () => {
    expect(row().props.disabled).toBe(false);
    row().props.onPress();
    await vi.advanceTimersByTimeAsync(1);
  });

describe("a row ticked on the phone", () => {
  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    Object.assign(term, { on: false, drop: false });
    const a = { ...agent(`t${++n}`, "w1"), alive: true, status: "needs_feedback" } as Agent;
    await act(async () => {
      view = create(createElement(Host, { a }));
      await vi.advanceTimersByTimeAsync(5);
    });
    await wait(4_600);
  });
  afterEach(async () => {
    await act(async () => view.unmount());
    vi.useRealTimers();
  });

  it("shows at once, and stays", async () => {
    await tap();
    expect(shown()).toBe(true);
    await wait(10_000);
    expect([term.on, shown()]).toEqual([true, true]);
  });

  it("ticked and unticked between two reads, shows unticked", async () => {
    await tap();
    await wait(850);
    await tap();
    expect([term.on, shown()]).toEqual([false, false]);
    await wait(10_000);
    expect(shown()).toBe(false);
  });

  it("goes back when the terminal never took the key", async () => {
    term.drop = true;
    await tap();
    await wait(3_000);
    expect([term.on, shown()]).toEqual([false, false]);
  });
});
