// New task's bar over the keyboard: there with Start whenever the keyboard is
// up, on every opening, and clear of it.
import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ on: {} as Record<string, Set<(e: unknown) => void>>, height: 0, along: vi.fn() }));
vi.mock("react-native", () => {
  const tag = (name: string) => (p: Record<string, unknown> & { children?: ReactNode }) => createElement(name, p, p.children);
  return {
    Platform: { OS: "ios" },
    StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
    Text: tag("span"),
    View: tag("div"),
    Keyboard: {
      isVisible: () => m.height > 0,
      metrics: () => (m.height ? { height: m.height } : undefined),
      scheduleLayoutAnimation: m.along,
      addListener: (name: string, f: (e: unknown) => void) => {
        (m.on[name] ??= new Set()).add(f);
        return { remove: () => void m.on[name].delete(f) };
      },
    },
  };
});
vi.mock("expo-router/react-navigation", () => ({ HeaderHeightContext: {} }));
vi.mock("@/theme", () => ({ C: {}, T: {} }));
vi.mock("@/components/Button", () => ({ Button: (p: Record<string, unknown>) => createElement("button", p) }));

import { StartBar } from "@/components/StartBar";

const start = vi.fn();
const bar = (more = {}) => createElement(StartBar, { summary: "garden · new worktree · Claude", problem: "", a11y: "Start on studio", ready: true, busy: false, onStart: start, ...more });
const move = (height: number) =>
  act(() => {
    m.height = height;
    for (const f of [...(m.on[height ? "keyboardWillShow" : "keyboardWillHide"] ?? [])]) f({ endCoordinates: { height } });
  });
const open = (more = {}) => {
  let r!: ReactTestRenderer;
  act(() => void (r = create(bar(more))));
  return r;
};
const button = (r: ReactTestRenderer) => r.root.find((n) => (n.type as unknown) === "button");

describe("New task's bar over the keyboard", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.assign(m, { on: {}, height: 0 });
    vi.clearAllMocks();
  });

  it("comes with the keyboard, on its curve, as far up as it reaches, and goes with it", () => {
    const r = open();
    expect(r.toJSON()).toBeNull();
    move(336);
    expect(JSON.stringify(r.toJSON())).toContain("garden · new worktree · Claude");
    expect((r.toJSON() as unknown as { props: { style: { paddingBottom: number } } }).props.style.paddingBottom).toBe(336);
    act(() => button(r).props.onPress());
    expect(start).toHaveBeenCalledTimes(1);
    move(0);
    expect(r.toJSON()).toBeNull();
    expect(m.along).toHaveBeenCalledTimes(2);
  });

  it("is there on a later opening, and at once when the keyboard is already up", () => {
    const first = open();
    move(336);
    act(() => first.unmount());
    expect([...m.on.keyboardWillShow, ...m.on.keyboardWillHide]).toEqual([]);
    const again = open();
    expect(button(again).props.a11y).toBe("Start on studio");
  });

  it("says why Start failed in place of what it will do, and is off when it can't start", () => {
    m.height = 336;
    const r = open({ problem: "That branch exists.", ready: false });
    expect(JSON.stringify(r.toJSON())).toContain("That branch exists.");
    expect(JSON.stringify(r.toJSON())).not.toContain("garden");
    expect(button(r).props.disabled).toBe(true);
  });
});
