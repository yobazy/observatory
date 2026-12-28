// A conversation opened again (useTranscript.ts): there at once, with only
// what's new read; a new session starts from nothing.
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Agent } from "@shared/nebula/types";

const m = vi.hoisted(() => ({ asked: [] as (number | null)[], entries: [] as { n: number; kind: string; text: string }[] }));
vi.mock("react-native", () => ({ AppState: { currentState: "active" } }));
vi.mock("@/nebula/outbox", () => ({ noteNewLog: () => {} }));
vi.mock("@/nebula/store", () => ({ useApp: (f: (s: unknown) => unknown) => f({ live: { pc: { socket: "up" } } }) }));
vi.mock("@/nebula/client", () => ({
  errText: String,
  conn: () => ({
    readTranscript: async (_: unknown, from: number | null) => {
      m.asked.push(from);
      return { entries: m.entries.filter((e) => from === null || e.n >= from), dropped: 0 };
    },
  }),
}));

import { forgetReads, useTranscriptRead } from "@/nebula/useTranscript";

let first: unknown;
let now: ReturnType<typeof useTranscriptRead>;
function Screen({ session }: { session: string }) {
  now = useTranscriptRead("pc", { id: "a", session_id: session, status: "finished" } as unknown as Agent);
  if (first === "none") first = now.transcript;
  return null;
}
let shown: ReactTestRenderer | null = null;
async function open(session = "s1") {
  first = "none";
  await act(async () => void (shown = create(createElement(Screen, { session }))));
}
const close = () => act(() => shown!.unmount());
beforeEach(() => {
  vi.useFakeTimers();
  forgetReads();
  m.asked = [];
  m.entries = [{ n: 1, kind: "user", text: "hi" }, { n: 2, kind: "assistant", text: "hello" }];
});
afterEach(() => {
  close();
  vi.useRealTimers();
});

it("is there at once the second time, and reads on from its last entry", async () => {
  await open();
  expect(first).toBeUndefined();
  close();
  m.entries.push({ n: 3, kind: "user", text: "more" });
  await open();
  expect((first as { entries: unknown[] }).entries).toHaveLength(2);
  expect(m.asked).toEqual([null, 2]);
  expect(now.transcript?.entries.map((e) => e.n)).toEqual([1, 2, 3]);
});

it("starts a new session from nothing", async () => {
  await open();
  close();
  await open("s2");
  expect(first).toBeUndefined();
  expect(m.asked).toEqual([null, null]);
});
