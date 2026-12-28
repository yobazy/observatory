// What comes back seconds after a tap: a recording's words go to what's typed
// by then, and a switch waits where it was put until the machine answers.
import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ transcribe: vi.fn(), toast: vi.fn(), mode: vi.fn() }));
vi.mock("react-native", () => {
  const tag = (name: string) => (p: Record<string, unknown> & { children?: ReactNode }) => createElement(name, p, p.children);
  return { ActivityIndicator: tag("i"), Pressable: tag("button"), Text: tag("span"), View: tag("div"), Switch: tag("input"), Linking: { openSettings: vi.fn() }, Platform: { OS: "ios" }, Animated: { View: tag("div") }, StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1, absoluteFill: {} } };
});
vi.mock("expo-audio", () => ({
  RecordingPresets: {},
  requestRecordingPermissionsAsync: async () => ({ granted: true }),
  setAudioModeAsync: m.mode,
  useAudioRecorder: () => ({ prepareToRecordAsync: async () => {}, record() {}, stop: async () => {}, uri: "file:///a.m4a" }),
}));
vi.mock("@/api/api", () => ({ transcribe: m.transcribe }));
vi.mock("@/nebula/client", () => ({ errText: (e: Error) => e.message }));
vi.mock("@/nebula/store", () => ({ getApp: () => ({}), hostOf: () => ({ id: "pc" }), useApp: () => true }));
vi.mock("@/nebula/toast", () => ({ toast: m.toast }));
vi.mock("@/lib/haptics", () => ({ haptic: { press() {}, ok() {}, warn() {}, tap() {} } }));
vi.mock("@/lib/joy", () => ({ SPRING: {} }));
vi.mock("@/lib/motion", () => ({ native: true, useReduceMotion: () => false }));
vi.mock("@/theme", () => ({ C: { done: "#00ff00", night: "#000000" }, R: {}, T: {}, TAP: 44, isLight: false }));
vi.mock("@/components/icons", () => ({ Glyph: () => null }));

import { Mic } from "@/components/Mic";
import { Toggle } from "@/components/Toggle";

let view: ReactTestRenderer;
const all = (type: string) => view.root.findAll((x) => (x.type as unknown) === type);
const later = () => {
  let done!: (v: string) => void;
  const p = new Promise<string>((r) => (done = r));
  return { p, done };
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("fetch", async () => ({ blob: async () => ({ type: "audio/m4a" }) }));
  m.toast.mockReset();
  m.mode.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe("the mic", () => {
  const mic = (onText: (t: string) => void) => createElement(Mic, { hostId: "pc", onText });
  const press = async (label: RegExp) => act(async () => all("button").find((b) => label.test(b.props.accessibilityLabel))!.props.onPress());

  it("gives its words to what's typed by the time they come", async () => {
    const words = later();
    m.transcribe.mockReturnValue(words.p);
    const old = vi.fn();
    const now = vi.fn();
    await act(async () => void (view = create(mic(old))));
    await press(/./);
    await press(/^(?!Cancel)/);
    await act(async () => view.update(mic(now)));
    await act(async () => words.done("and round it"));
    expect(old).not.toHaveBeenCalled();
    expect(now).toHaveBeenCalledWith("and round it");
    await act(async () => view.unmount());
  });

  it("says a recording ended when you leave in the middle of it, and gives the sound back", async () => {
    await act(async () => void (view = create(mic(vi.fn()))));
    await press(/./);
    await act(async () => view.unmount());
    expect(m.mode).toHaveBeenLastCalledWith({ allowsRecording: false });
    expect(m.toast).toHaveBeenCalledTimes(1);
  });
});

describe("a switch", () => {
  it("stays where it's put while the machine is asked, and goes back if it refused", async () => {
    const answer = later();
    await act(async () => void (view = create(createElement(Toggle, { on: false, label: "Notifications", onChange: () => answer.p }))));
    await act(async () => all("input")[0].props.onValueChange(true));
    expect(all("input")[0].props.value).toBe(true);
    await act(async () => answer.done("refused"));
    expect(all("input")[0].props.value).toBe(false);
    await act(async () => view.unmount());
  });
});
