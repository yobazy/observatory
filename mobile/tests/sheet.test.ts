// A sheet on its way out (Sheet.tsx): what it was about is often let go of
// at the same tap that closes it, so it keeps what it said until it's gone;
// and closed it draws nothing at all.
import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ still: false, ends: [] as (() => void)[] }));
vi.mock("react-native", () => {
  const tag = (name: string) => (p: Record<string, unknown>) => createElement(name, { onLayout: p.onLayout, onPress: p.onPress }, p.children as ReactNode);
  class Value {
    setValue() {}
    interpolate() {
      return this;
    }
  }
  const run = () => ({ start: (f?: (r: { finished: boolean }) => void) => void (f && m.ends.push(() => f({ finished: true }))), stop() {} });
  return {
    Appearance: {},
    Animated: { View: tag("a-view"), Value, add: () => 0, spring: run, timing: run },
    Easing: { in: () => 0, quad: 0 },
    Modal: tag("modal"),
    PanResponder: { create: () => ({ panHandlers: {} }) },
    Platform: { OS: "ios", select: () => undefined },
    Pressable: tag("press"),
    ScrollView: tag("scroll"),
    StyleSheet: { create: (s: unknown) => s, absoluteFill: {}, hairlineWidth: 1 },
    Text: tag("text"),
    View: tag("view"),
    useWindowDimensions: () => ({ width: 390, height: 844 }),
  };
});
vi.mock("react-native-screens", () => ({ FullWindowOverlay: (p: { children: ReactNode }) => p.children }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock("@/lib/haptics", () => ({ haptic: { tap() {} } }));
vi.mock("@/lib/keyboard", () => ({ useKeyboardHeight: () => 0 }));
vi.mock("@/lib/motion", () => ({ native: true, stillNow: () => m.still, useReduceMotion: () => m.still }));
vi.mock("@/components/icons", () => ({ Glyph: () => null }));

import { Sheet } from "@/components/Sheet";

const at = (open: boolean, name?: string) => createElement(Sheet, { open, title: name, groups: name ? [[{ label: `Archive ${name}`, onPress() {} }]] : [], onClose() {} });
const said = (r: ReactTestRenderer) => JSON.stringify(r.toJSON());

describe("a sheet closing", () => {
  beforeEach(() => Object.assign(m, { still: false, ends: [] }));

  it("keeps what it said until it has slid away, then draws nothing", () => {
    let r!: ReactTestRenderer;
    act(() => void (r = create(at(false))));
    expect(r.toJSON()).toBeNull();
    act(() => r.update(at(true, "Search")));
    act(() => r.root.findAll((n) => (n.type as unknown) === "a-view").at(-1)!.props.onLayout({ nativeEvent: { layout: { height: 300 } } }));
    // Closed by what it was about going.
    act(() => r.update(at(false)));
    expect(said(r)).toContain("Archive Search");
    act(() => m.ends.at(-1)!());
    expect(r.toJSON()).toBeNull();
  });

  it("takes no tap on a row while it slides away", () => {
    const run = vi.fn();
    const sheet = (open: boolean) => createElement(Sheet, { open, groups: open ? [[{ label: "Remove", onPress: run }]] : [], onClose() {} });
    const tap = (r: ReactTestRenderer) => r.root.findAll((n) => typeof n.props.onPress === "function" && JSON.stringify(n.findAll((x) => x.props.children === "Remove").length) !== "0").at(-1)!.props.onPress();
    let r!: ReactTestRenderer;
    act(() => void (r = create(sheet(true))));
    act(() => tap(r));
    act(() => r.update(sheet(false)));
    act(() => tap(r));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("fades, never cuts, under Reduce Motion", () => {
    m.still = true;
    let r!: ReactTestRenderer;
    act(() => void (r = create(at(true, "Search"))));
    act(() => r.update(at(false)));
    expect(said(r)).toContain("Archive Search");
    act(() => m.ends.at(-1)!());
    expect(r.toJSON()).toBeNull();
  });
});
