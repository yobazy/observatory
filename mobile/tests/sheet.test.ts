// A sheet on its way out (Sheet.tsx): what it was about is often let go of
// at the same tap that closes it, so it keeps what it said until it's gone;
// and closed it draws nothing at all. Its drag: it goes on from wherever it's
// caught, and says it's closed as it's let go.
import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ still: false }));
vi.mock("react-native", () => {
  const tag = (name: string) => (p: Record<string, unknown>) => createElement(name, { onPress: p.onPress }, p.children as ReactNode);
  return {
    Appearance: {},
    Modal: tag("modal"),
    Platform: { OS: "ios", select: () => undefined },
    Pressable: tag("press"),
    StyleSheet: { create: (s: unknown) => s, absoluteFill: {}, hairlineWidth: 1 },
    Text: tag("text"),
    View: tag("view"),
    useWindowDimensions: () => ({ width: 390, height: 844 }),
  };
});
vi.mock("react-native-screens", () => ({ FullWindowOverlay: (p: { children: ReactNode }) => p.children }));
vi.mock("react-native-safe-area-context", () => ({ initialWindowMetrics: null, useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock("@/lib/haptics", () => ({ haptic: { tap() {} } }));
vi.mock("@/lib/keyboard", () => ({ useKeyboardHeight: () => 0 }));
vi.mock("@/lib/motion", () => ({ stillNow: () => m.still, useReduceMotion: () => m.still }));
vi.mock("@/components/icons", () => ({ Glyph: () => null }));

import { Sheet } from "@/components/Sheet";
import { anims } from "./stubs/reanimated";
import { finger, type Pan } from "./stubs/gestures";

const at = (open: boolean, name?: string) => createElement(Sheet, { open, title: name, groups: name ? [[{ label: `Archive ${name}`, onPress() {} }]] : [], onClose() {} });
const said = (r: ReactTestRenderer) => JSON.stringify(r.toJSON());

describe("a sheet closing", () => {
  beforeEach(() => fresh());

  it("keeps what it said until it has slid away, then draws nothing", () => {
    let r!: ReactTestRenderer;
    act(() => void (r = create(at(false))));
    expect(r.toJSON()).toBeNull();
    act(() => r.update(at(true, "Search")));
    act(() => r.root.findAll((n) => (n.type as unknown) === "a-view").at(-1)!.props.onLayout({ nativeEvent: { layout: { height: 300 } } }));
    // Closed by what it was about going.
    act(() => r.update(at(false)));
    expect(said(r)).toContain("Archive Search");
    act(() => anims.at(-1)!.end());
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
    act(() => anims.at(-1)!.end());
    expect(r.toJSON()).toBeNull();
  });
});

const fresh = () => {
  m.still = false;
  anims.length = 0;
};

describe("a sheet dragged", () => {
  beforeEach(fresh);

  const opened = (held = false) => {
    const onClose = vi.fn();
    const sheet = (open: boolean) => createElement(Sheet, { open, held, groups: [[{ label: "Remove", onPress() {} }]], onClose });
    let r!: ReactTestRenderer;
    act(() => void (r = create(sheet(true))));
    act(() => r.root.findAll((n) => (n.type as unknown) === "a-view").at(-1)!.props.onLayout({ nativeEvent: { layout: { height: 300 } } }));
    // The grabber's, then its rows'.
    const [grabber, rows] = r.root.findAll((n) => (n.type as unknown) === "pan").map((n) => finger(n.props.gesture as Pan));
    return { r, sheet, onClose, grabber, rows };
  };

  it.each(["grabber", "rows"] as const)("let go far enough by its %s, is closed at once, and flies out one time", (by) => {
    const { r, sheet, onClose, [by]: f } = opened();
    f.down();
    f.move(0, 150);
    anims.length = 0;
    act(() => f.up(300));
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => r.update(sheet(false)));
    expect(anims).toMatchObject([{ to: 340, velocity: 300 }]);
    act(() => anims[0].end());
    expect(r.toJSON()).toBeNull();
  });

  it("comes back when whoever has it open keeps it open", () => {
    const { grabber, onClose } = opened();
    grabber.move(0, 150);
    act(() => grabber.up());
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => anims.at(-1)!.end());
    expect(anims.at(-1)!.to).toBe(0);
  });

  it("comes back when it's not gone far, the drag is taken away, or it's held", () => {
    for (const [held, dy, v, taken] of [[false, 40, 0, false], [false, 250, 0, true], [true, 250, 2000, false]] as const) {
      const { grabber, onClose } = opened(held);
      grabber.move(0, dy);
      grabber.up(v, taken);
      expect(anims.at(-1)!.to).toBe(0);
      expect(onClose).not.toHaveBeenCalled();
    }
  });

  it("goes on to its place after a touch that wasn't a drag", () => {
    const { grabber } = opened();
    anims.length = 0;
    grabber.down();
    grabber.up();
    expect(anims.map((a) => a.to)).toEqual([0]);
  });
});
