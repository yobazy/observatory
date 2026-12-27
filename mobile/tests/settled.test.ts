// When a pushed screen shows what it has read (settled.ts): once it's slid
// in, or a moment after with nothing to say so; a tab at once.
import { createElement } from "react";
import { act, create } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ end: null as null | ((e: { data: { closing: boolean } }) => void) }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-router", () => {
  const nav = { addListener: (_: string, f: typeof m.end) => ((m.end = f), () => {}) };
  return { useNavigation: () => nav };
});

import { useSettled } from "@/lib/settled";

let now = false;
const Screen = ({ slides }: { slides: boolean }) => ((now = useSettled(slides)), null);
const open = (slides = true) => act(() => void create(createElement(Screen, { slides })));
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("waits for the slide in, not one going out", () => {
  open();
  act(() => m.end!({ data: { closing: true } }));
  expect(now).toBe(false);
  act(() => m.end!({ data: { closing: false } }));
  expect(now).toBe(true);
});

it("never waits long, and a tab not at all", () => {
  open();
  expect(now).toBe(false);
  act(() => void vi.advanceTimersByTime(400));
  expect(now).toBe(true);
  open(false);
  expect(now).toBe(true);
});
