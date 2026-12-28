// What the phone asks about its checkouts on no branch, and when again.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EMPTY } from "@shared/hub/world";
import { agent, project, worktree } from "./fixtures";

const m = vi.hoisted(() => ({ invoke: vi.fn(), front: "active" }));
vi.mock("react-native", () => ({ AppState: { get currentState() { return m.front; }, addEventListener: () => ({ remove() {} }) } }));
vi.mock("@/nebula/client", () => ({ conn: () => ({ invoke: m.invoke }) }));

const { keepCopies } = await import("@/nebula/copies");
const { noteCopies, allCopies, treeName } = await import("@/nebula/copyFacts");
const { setApp, NO_LIVE } = await import("@/nebula/store");

const one = worktree("w1", "p", "detached @ 6e20c94");
const two = worktree("w2", "p", "detached @ 00663e6");
const world = { ...EMPTY, loaded: true, link: { state: "connected" as const }, projects: { p: project("p", "shop") }, worktrees: { w0: worktree("w0", "p"), w1: one, w2: two }, agents: {} };
const live = (socket: string) => setApp({ live: { pc: { ...NO_LIVE, socket, world } as never } });
const says = (state: string) => m.invoke.mockResolvedValue({ asked: true, commits: { "6e20c94": { pr: { number: 621, state }, main: null }, "00663e6": { pr: { number: 615, state: "merged" }, main: null } } });
const settle = () => vi.advanceTimersByTimeAsync(0);

let stop = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  m.invoke.mockReset();
  m.front = "active";
  noteCopies([...allCopies().keys()].map((k) => [k, undefined as never]));
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

it("asks once for all of a project's, when its machine comes up", async () => {
  says("open");
  live("down");
  stop = keepCopies();
  await settle();
  expect(m.invoke).not.toHaveBeenCalled();
  expect(treeName("pc", one)).toBe("Copy at 6e20c94");
  live("up");
  await settle();
  expect(m.invoke.mock.calls.map((c) => c[1].commits)).toEqual([["6e20c94", "00663e6"]]);
  expect(treeName("pc", one)).toBe("Copy of #621, still open");
  expect(treeName("pc", one, { a: agent("a", "w1", { name: "Review PR #621", recent_prompts: [] }) })).toBe("Reviewer’s copy of #621, still open");
});

it("asks again about an open one, not a merged one, and only in front", async () => {
  says("open");
  live("up");
  stop = keepCopies();
  await settle();
  says("merged");
  m.front = "background";
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(m.invoke).toHaveBeenCalledTimes(1);
  m.front = "active";
  await vi.advanceTimersByTimeAsync(30_000);
  expect(m.invoke.mock.calls[1][1].commits).toEqual(["6e20c94"]);
  expect(treeName("pc", one)).toBe("Copy of #621, merged");
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(m.invoke).toHaveBeenCalledTimes(2);
});

it("asks again at once when the machine dropped mid-question", async () => {
  m.invoke.mockImplementation(async () => {
    live("down");
    throw new Error("cut off");
  });
  live("up");
  stop = keepCopies();
  await settle();
  says("open");
  live("up");
  await settle();
  expect(treeName("pc", one)).toBe("Copy of #621, still open");
});
