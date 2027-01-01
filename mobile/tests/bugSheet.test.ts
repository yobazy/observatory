// The report sheet over an open form: iOS refuses a second Modal from the
// root, and the sheet then never showed and blocked every later report. The
// real BugReport and Sheet, drawn with React Native's parts as plain tags.
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({ OS: "ios", Version: "27.2" }));

vi.mock("react-native", () => {
  const tag = (name: string) => (p: { children?: ReactNode }) => createElement(name, null, typeof p.children === "function" ? null : p.children);
  class Value {
    setValue() {}
    interpolate() {
      return 0;
    }
  }
  return {
    ActivityIndicator: tag("busy"),
    Animated: {      createAnimatedComponent: (c: unknown) => c,
 View: tag("div"), Value, add: () => 0 },
    Easing: {},
    Image: tag("picture"),
    Modal: (p: { visible: boolean; children?: ReactNode }) => (p.visible ? createElement("rn-modal", null, p.children) : null),
    PanResponder: { create: () => ({ panHandlers: {} }) },
    Platform: phone,
    Pressable: tag("button"),
    StyleSheet: { create: (s: unknown) => s, absoluteFill: {}, hairlineWidth: 1 },
    useWindowDimensions: () => ({ width: 390, height: 844 }),
    Text: tag("span"),
    TextInput: tag("textarea"),
    View: tag("div"),
  };
});
vi.mock("react-native-screens", () => ({ FullWindowOverlay: (p: { children: ReactNode }) => createElement("over-window", null, p.children) }));
vi.mock("react-native-safe-area-context", () => ({ initialWindowMetrics: null, useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("react-native-view-shot", () => ({ captureScreen: vi.fn() }));
vi.mock("expo-router", () => ({ router: {}, useSegments: () => ["new"], usePathname: () => "/new", useGlobalSearchParams: () => ({}) }));
vi.mock("expo-screen-capture", () => ({ addScreenshotListener: vi.fn() }));
vi.mock("expo-updates", () => ({}));
vi.mock("expo-application", () => ({}));
vi.mock("@/nebula/client", () => ({}));
vi.mock("@/nebula/store", () => ({ getApp: () => ({ hosts: [], lastHost: null }) }));
vi.mock("@/nebula/fleet", () => ({ useProjectGroups: () => [] }));
vi.mock("@/nebula/toast", () => ({}));
vi.mock("@/nebula/uploader", () => ({}));
vi.mock("@/nebula/worktrees", () => ({}));
vi.mock("@/lib/updater", () => ({ updatesOn: false }));
vi.mock("@/lib/haptics", () => ({ haptic: {} }));
vi.mock("@/lib/keyboard", () => ({ useKeyboardHeight: () => 0 }));
vi.mock("@/lib/motion", () => ({ native: true, useAt: () => () => 0, stillNow: () => true, useReduceMotion: () => true }));
vi.mock("@/lib/joy", () => ({ DUR: {}, SPRING: {}, PRESS_SCALE: 0.97, releaseVelocity: () => 0 }));
vi.mock("@/components/SettingRows", () => ({ Segments: () => null }));
vi.mock("@/theme", () => ({ SECTION: {}, C: {}, LH: {}, R: {}, T: {}, TAP: 44 }));

import { BugReport } from "@/components/BugReport";
import { Sheet } from "@/components/Sheet";
import { closeBugReport, openBugReport } from "@/nebula/bugReport";

const meta = { screen: "new", path: "/new", version: "0.1.0", platform: "ios 27.2", at: new Date(2026, 11, 21) };
const drawn = () => renderToStaticMarkup(createElement(BugReport));

describe("the report sheet on screen", () => {
  afterEach(() => {
    closeBugReport();
    phone.OS = "ios";
  });

  it("is drawn over the window on iOS, never as a Modal a form could keep out", () => {
    expect(drawn()).toBe("");
    openBugReport({ shot: "file:///a.jpg", meta });
    expect(drawn()).toMatch(/^<over-window>.*Report a bug.*Send.*<\/over-window>$/);
    expect(drawn()).not.toContain("rn-modal");
  });

  it("stays a Modal on Android and the web, where one opens over another", () => {
    openBugReport({ shot: null, meta });
    for (const os of ["android", "web"]) {
      phone.OS = os;
      expect(drawn()).toMatch(/^<rn-modal>.*Report a bug.*<\/rn-modal>$/);
    }
  });

  it("leaves every other sheet a Modal on iOS", () => {
    const other = renderToStaticMarkup(createElement(Sheet, { open: true, title: "Thread", onClose() {} }));
    expect(other).toMatch(/^<rn-modal>.*Thread.*<\/rn-modal>$/);
  });
});
