// The dots stay for the reply that grows out of them (ThreadChat.tsx): a
// thread says it's done a beat before its last words are read.
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LINGER_MS, useLinger } from "@/lib/linger";

const drawn: boolean[] = [];
const Dots = (p: { on: boolean; at: number }) => (drawn.push(useLinger(p.on, p.at)), null);
const dots = (on: boolean, at: number) => createElement(Dots, { on, at });
let r: ReactTestRenderer;
beforeEach(() => {
  vi.useFakeTimers();
  act(() => void (r = create(dots(true, 7))));
  drawn.length = 0;
});
afterEach(() => void vi.useRealTimers());

it("never a draw without them between done and the reply", () => {
  act(() => r.update(dots(false, 7)));
  expect(drawn.every(Boolean)).toBe(true);
  act(() => r.update(dots(false, 8)));
  expect(drawn.at(-1)).toBe(false);
});

it("they don't stay when the reply came with it, or never comes", () => {
  act(() => r.update(dots(false, 8)));
  expect(drawn.at(-1)).toBe(false);
  act(() => r.update(dots(true, 8)));
  act(() => r.update(dots(false, 8)));
  expect(drawn.at(-1)).toBe(true);
  act(() => void vi.advanceTimersByTime(LINGER_MS + 10));
  expect(drawn.at(-1)).toBe(false);
});
