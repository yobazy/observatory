import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";

// S108: the day strip as drawn, under react-test-renderer. React Native
// itself doesn't load under Node, so its parts are stood in for: Views and
// Texts as plain elements, Animated that holds still, and a PanResponder
// whose gesture the test hands in (`dx` on the move and release events).
vi.mock("react-native", async () => {
  const { createElement: h } = await import("react");
  const host = (name: string) => (props: Record<string, unknown>) => h(name, props, props.children as never);
  const still = { start() {}, stop() {} };
  class Value {
    constructor(public v: number) {}
    setValue(v: number) {
      this.v = v;
    }
    interpolate() {
      return this;
    }
  }
  type Cfg = Record<string, ((e: unknown, g: { dx: number }) => unknown) | undefined>;
  return {
    View: host("View"),
    Text: host("Text"),
    Animated: { View: host("Animated.View"), Value, spring: () => still, timing: () => still, loop: () => still, sequence: () => still },
    Easing: { inOut: (f: unknown) => f, out: (f: unknown) => f, sin: (x: number) => x, quad: (x: number) => x },
    PanResponder: {
      create: (c: Cfg) => ({
        panHandlers: {
          onResponderGrant: (e: unknown) => c.onPanResponderGrant?.(e, { dx: 0 }),
          onResponderMove: (e: { dx: number }) => c.onPanResponderMove?.(e, { dx: e.dx }),
          onResponderRelease: (e: { dx: number }) => c.onPanResponderRelease?.(e, { dx: e.dx }),
        },
      }),
    },
    StyleSheet: { create: <T>(s: T) => s, hairlineWidth: 0.5 },
    // theme.ts reads the system appearance at launch: none here.
    Appearance: { getColorScheme: () => null },
    Platform: { OS: "ios", select: (o: Record<string, unknown>) => o.ios ?? o.default },
  };
});
const taps = vi.hoisted(() => ({ tap: 0 }));
vi.mock("@/lib/haptics", () => ({ haptic: { tap: () => taps.tap++, press: () => {}, ok: () => {}, warn: () => {}, heavy: () => {} } }));
vi.mock("@/lib/motion", () => ({ native: false, useReduceMotion: () => true }));

import { readPushPrefs } from "@shared/nebula/pushPrefs";
import { QuietStrip } from "@/components/QuietStrip";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WIDTH = 336;
type Save = (key: "quietFrom" | "quietTo", clock: number) => void;

function draw(prefs: Record<string, unknown>, onSave: Save = () => {}) {
  let r!: ReactTestRenderer;
  act(() => {
    r = create(createElement(QuietStrip, { p: readPushPrefs(prefs), h24: false, onSave }));
  });
  act(() => byId(r, "quiet-strip").props.onLayout({ nativeEvent: { layout: { width: WIDTH, height: 104 } } }));
  return r;
}
const byId = (r: ReactTestRenderer, id: string): ReactTestInstance => r.root.find((n) => typeof n.type === "string" && n.props.testID === id);
const summary = (r: ReactTestRenderer) => byId(r, "quiet-summary").props.children;
const leftOf = (n: ReactTestInstance) => (n.props.style as object[]).flat().reduce<number | undefined>((l, s) => (s && "left" in s ? (s as { left: number }).left : l), undefined);

describe("Settings › Notifications' day strip", () => {
  beforeEach(() => {
    taps.tap = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a drag from 22:00 to 23:10 snaps the start to 23:15, a tap at each step, saved once on release", () => {
    const onSave = vi.fn<Save>();
    const r = draw({}, onSave);
    const start = () => byId(r, "quiet-from");
    // The default 5 PM check-in makes the strip a whole day: 336 points for 1440 minutes.
    const dx = (70 / 1440) * WIDTH;
    act(() => start().props.onResponderGrant({}));
    for (const part of [0.2, 0.4, 0.6, 0.8, 1]) act(() => start().props.onResponderMove({ dx: dx * part }));
    expect(onSave).not.toHaveBeenCalled();
    expect(summary(r)).toBe("Quiet 11:15 PM–8 AM · Brief off · 2 check-ins");
    expect(start().props.accessibilityValue).toEqual({ text: "11:15 PM" });
    // 22:15, 22:30, 22:45, 23:00, 23:15.
    expect(taps.tap).toBe(5);
    act(() => start().props.onResponderRelease({ dx }));
    expect(onSave.mock.calls).toEqual([["quietFrom", 23 * 60 + 15]]);
  });

  it("a drag let go where it started saves nothing", () => {
    const onSave = vi.fn<Save>();
    const r = draw({}, onSave);
    const end = () => byId(r, "quiet-to");
    act(() => end().props.onResponderGrant({}));
    act(() => end().props.onResponderMove({ dx: 20 }));
    act(() => end().props.onResponderMove({ dx: 1 }));
    act(() => end().props.onResponderRelease({ dx: 1 }));
    expect(onSave).not.toHaveBeenCalled();
    expect(summary(r)).toBe("Quiet 10 PM–8 AM · Brief off · 2 check-ins");
  });

  it("with the brief on and check-ins at 12 and 17, the marks sit at their hours and the line sums it up", () => {
    const r = draw({ briefOn: true });
    expect(summary(r)).toBe("Quiet 10 PM–8 AM · Brief on · 2 check-ins");
    // 6 PM is the left edge; noon is 18 hours along, 5 PM 23, the brief's 8:30 AM 14.5.
    expect(leftOf(byId(r, "checkin-720"))! + 13).toBe(252);
    expect(leftOf(byId(r, "checkin-1020"))! + 13).toBe(322);
    expect(leftOf(byId(r, "brief-mark"))! + 32).toBe(203);
    expect(leftOf(byId(r, "quiet-from"))! + 22).toBe(56);
    expect(leftOf(byId(r, "quiet-to"))! + 22).toBe(196);
  });

  it("VoiceOver reads each handle as an adjustable time, and a swipe up saves a step later once it settles", () => {
    vi.useFakeTimers();
    const onSave = vi.fn<Save>();
    const r = draw({}, onSave);
    const start = () => byId(r, "quiet-from");
    expect(start().props.accessibilityRole).toBe("adjustable");
    expect(start().props.accessibilityLabel).toBe("Quiet hours start");
    expect(start().props.accessibilityValue).toEqual({ text: "10 PM" });
    expect(byId(r, "quiet-to").props.accessibilityValue).toEqual({ text: "8 AM" });
    act(() => start().props.onAccessibilityAction({ nativeEvent: { actionName: "increment" } }));
    act(() => start().props.onAccessibilityAction({ nativeEvent: { actionName: "increment" } }));
    expect(start().props.accessibilityValue).toEqual({ text: "10:30 PM" });
    expect(onSave).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1000));
    expect(onSave.mock.calls).toEqual([["quietFrom", 22 * 60 + 30]]);
  });

  it("with quiet hours off there are no handles, and the line says so", () => {
    const r = draw({ quietHours: false });
    expect(r.root.findAll((n) => n.props.testID === "quiet-from")).toEqual([]);
    expect(summary(r)).toBe("Quiet hours off · Brief off · 2 check-ins");
  });
});
