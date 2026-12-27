// A sheet on its way out (Sheet.tsx): what it was about is often let go of
// at the same tap that closes it, so it keeps what it said until it's gone;
// and closed it draws nothing at all. Its drag: it goes on from wherever it's
// caught, and says it's closed as it's let go.
import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ still: false, ends: [] as (() => void)[], y: null as null | { v: number }, to: [] as number[], pan: {} as Record<string, (e: null, g: { dy: number; vy: number }) => void> }));
vi.mock("react-native", () => {
  const tag = (name: string) => (p: Record<string, unknown>) => createElement(name, { onLayout: p.onLayout, onPress: p.onPress }, p.children as ReactNode);
  class Value {
    constructor(public v: number) {
      m.y ??= this;
    }
    setValue(v: number) {
      this.v = v;
    }
    stopAnimation() {}
    interpolate() {
      return this;
    }
  }
  const run = (_: unknown, c: { toValue: number }) => (m.to.push(c.toValue), { start: (f?: (r: { finished: boolean }) => void) => void (f && m.ends.push(() => f({ finished: true }))), stop() {} });
  return {
    Appearance: {},
    Animated: { View: tag("a-view"), Value, add: () => 0, spring: run, timing: run },
    Easing: { in: () => 0, quad: 0 },
    Modal: tag("modal"),
    PanResponder: { create: (c: typeof m.pan) => ((m.pan = c), { panHandlers: {} }) },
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
vi.mock("@/lib/motion", () => ({ native: true, stillNow: () => m.still, useReduceMotion: () => m.still, useAt: (y: { v: number }) => () => y.v }));
vi.mock("@/components/icons", () => ({ Glyph: () => null }));

import { Sheet } from "@/components/Sheet";

const at = (open: boolean, name?: string) => createElement(Sheet, { open, title: name, groups: name ? [[{ label: `Archive ${name}`, onPress() {} }]] : [], onClose() {} });
const said = (r: ReactTestRenderer) => JSON.stringify(r.toJSON());

describe("a sheet closing", () => {
  beforeEach(() => Object.assign(m, { still: false, ends: [], y: null, to: [] }));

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

describe("a sheet dragged", () => {
  beforeEach(() => Object.assign(m, { still: false, ends: [], y: null, to: [] }));

  const opened = (held = false) => {
    const onClose = vi.fn();
    const sheet = (open: boolean) => createElement(Sheet, { open, held, groups: [[{ label: "Remove", onPress() {} }]], onClose });
    let r!: ReactTestRenderer;
    act(() => void (r = create(sheet(true))));
    act(() => r.root.findAll((n) => (n.type as unknown) === "a-view").at(-1)!.props.onLayout({ nativeEvent: { layout: { height: 300 } } }));
    return { r, sheet, onClose };
  };
  const drag = (dy: number, vy = 0) => {
    m.pan.onPanResponderGrant(null, { dy: 0, vy: 0 });
    m.pan.onPanResponderMove(null, { dy, vy });
  };

  it("caught on its way, goes on from where it is", () => {
    opened();
    m.y!.v = 120;
    drag(30);
    expect(m.y!.v).toBe(150);
  });

  it("let go far enough, is closed at once, and flies out one time", () => {
    const { r, sheet, onClose } = opened();
    m.y!.v = 0;
    drag(150);
    m.to.length = 0;
    act(() => m.pan.onPanResponderRelease(null, { dy: 150, vy: 0.3 }));
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => r.update(sheet(false)));
    expect(m.to).toEqual([340]);
    act(() => m.ends.at(-1)!());
    expect(r.toJSON()).toBeNull();
  });

  it("comes back when it's kept open, held, or not gone far", () => {
    opened();
    m.y!.v = 0;
    drag(150);
    m.pan.onPanResponderRelease(null, { dy: 150, vy: 0 });
    m.ends.at(-1)!();
    expect(m.to.at(-1)).toBe(0);
    m.y!.v = 0;
    drag(40);
    m.pan.onPanResponderRelease(null, { dy: 40, vy: 0 });
    expect(m.to.at(-1)).toBe(0);
    m.y = null;
    const { onClose } = opened(true);
    drag(250);
    m.pan.onPanResponderRelease(null, { dy: 250, vy: 2 });
    expect(m.to.at(-1)).toBe(0);
    expect(onClose).not.toHaveBeenCalled();
  });
});
