// What a screen says while it waits on a machine (useAway.ts), and where the
// chat's glide measures a row (Glide.tsx).
import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ state: { hosts: [{ id: "a", name: "studio" }], live: {} as Record<string, unknown> } }));
vi.mock("@/nebula/store", () => ({ useApp: (pick: (s: unknown) => unknown) => pick(m.state) }));
vi.mock("react-native", () => {
  const tag = (name: string) => (p: Record<string, unknown>) => createElement(name, p, p.children as ReactNode);
  class Value {
    setValue() {}
  }
  return { Animated: { View: tag("a-view"), Value }, Dimensions: { get: () => ({ height: 800 }) }, View: tag("view"), Platform: { OS: "ios", select: () => undefined } };
});
vi.mock("@/lib/motion", () => ({ native: true, useReduceMotion: () => false }));

import { ANSWER_MS, useAway, type Away } from "@/nebula/useAway";
import { GlideRow, useGlide } from "@/components/Glide";

let seen: Away;
const Probe = () => ((seen = useAway()), null);
const at = (socket: string, link: string, downSince: number | null = null) => void (m.state = { ...m.state, live: { a: { socket, downSince, world: { link: { state: link } } } } });

describe("a machine whose nebula never answers", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("is waited for a while, then said not to be answering, on any screen", () => {
    at("up", "connecting");
    let r!: ReactTestRenderer;
    act(() => void (r = create(createElement(Probe))));
    expect(seen.noDaemon).toEqual([]);
    act(() => void vi.advanceTimersByTime(ANSWER_MS + 100));
    expect(seen.noDaemon.map((h) => h.name)).toEqual(["studio"]);
    // Another screen, opened now, doesn't begin the wait again.
    act(() => void create(createElement(Probe)));
    expect(seen.noDaemon).toHaveLength(1);
    // It answers.
    at("up", "connected");
    act(() => r.update(createElement(Probe)));
    expect(seen.noDaemon).toEqual([]);
  });

  it("is not blamed while its machine can't be reached", () => {
    at("down", "connecting", Date.now());
    act(() => void create(createElement(Probe)));
    act(() => void vi.advanceTimersByTime(ANSWER_MS * 2));
    expect(seen.noDaemon).toEqual([]);
    expect(seen.away).toHaveLength(1);
  });
});

it("a gliding row is measured on a view that never glides", () => {
  // On iOS a rect takes in the transform last drawn, long after it's over.
  const Chat = () => {
    const { glider, Provider } = useGlide();
    return createElement(Provider, { value: glider }, createElement(GlideRow, { id: "1", children: "hi" }));
  };
  let r!: ReactTestRenderer;
  act(() => void (r = create(createElement(Chat))));
  const slid = r.root.findAll((n) => (n.type as unknown) === "a-view");
  expect(slid).toHaveLength(1);
  expect(slid[0].props.style.transform).toHaveLength(1);
  expect(slid[0].props.ref).toBeUndefined();
  const held = r.root.findAll((n) => (n.type as unknown) === "view" && n.props.collapsable === false);
  expect(held).toHaveLength(1);
  expect(typeof held[0].props.ref).toBe("function");
  expect(held[0].props.style).toBeUndefined();
});
