// What keeps a screen still while other things go on: a machine, a chat row
// and a terminal's question that say what they said are the very same object,
// so nothing that draws them draws again. Each of these was the cause of
// frames dropped (ui-rounds.md, 2026-12-23).
import { describe, expect, it, vi } from "vitest";
import type { Entry } from "@shared/nebula/transcript";
import { chatItems } from "@shared/nebula/projectChat";
import { machinesOf } from "@/nebula/fleet";
import { leadRows } from "@/nebula/leadRows";
import { NO_LIVE } from "@/nebula/store";
import { EMPTY } from "@/nebula/reducer";
import { seeing } from "@/nebula/useTerminalAsk";
import { makeGate, through } from "@/nebula/asleep";
import { keepEach } from "@/lib/same";
import type { Host } from "@/api/hosts";
import { agent, project, worktree } from "./fixtures";
import { askUser, codexApproval } from "./screens";

vi.mock("react-native", () => ({ AppState: { currentState: "active" }, Platform: { OS: "ios" } }));
vi.mock("expo-router", () => ({ useIsFocused: () => true }));
vi.mock("@/nebula/screen", () => ({ readScreen: async () => null }));

const host = (id: string): Host => ({ id, name: id, address: `${id}:1`, token: "t", deviceId: null, pairedAt: 0 });
const live = (name: string) => ({ ...NO_LIVE, socket: "up" as const, world: { ...EMPTY, loaded: true, projects: { p: project("p", name) }, worktrees: { w: worktree("w", "p") }, agents: { a: agent("a", "w") } } });

describe("a machine nothing came from", () => {
  it("is the same one while another's threads change", () => {
    const hosts = [host("studio"), host("laptop")];
    const at = { studio: live("garden"), laptop: live("cart") };
    const [studio, laptop] = machinesOf({ hosts, live: at });
    const world = { ...at.laptop.world, agents: { a: agent("a", "w", { status: "running" }) } };
    const [studio2, laptop2] = machinesOf({ hosts, live: { ...at, laptop: { ...at.laptop, world } } });
    expect(studio2).toBe(studio);
    expect(laptop2).not.toBe(laptop);
    expect(laptop2.world.agents.a.status).toBe("running");
  });

  it("isn't, once its own name or link changes", () => {
    const at = { studio: live("garden") };
    const [was] = machinesOf({ hosts: [host("studio")], live: at });
    expect(machinesOf({ hosts: [{ ...host("studio"), name: "desk" }], live: at })[0]).not.toBe(was);
    expect(machinesOf({ hosts: [host("studio")], live: { studio: { ...at.studio, socket: "down" as never } } })[0].online).toBe(false);
  });
});

describe("a lead's chat as rows", () => {
  const said = (n: number, kind: "you" | "claude", text: string): Entry => ({ n, kind, text, at: n * 1_000, steps: [] }) as unknown as Entry;
  const rows = (entries: Entry[], working = false) =>
    leadRows({ items: chatItems(entries, { leadId: "a" }), agents: {}, latest: -1, named: new Map(), failed: [], sent: [], queued: [], working });

  it("keeps every row but the one that came", () => {
    const was = rows([said(1, "you", "Start the seed list"), said(2, "claude", "On it.")]);
    const now = keepEach(was, rows([said(1, "you", "Start the seed list"), said(2, "claude", "On it."), said(3, "claude", "Done.")]), (r) => r.key);
    expect(was.length).toBeGreaterThan(1);
    was.forEach((r, i) => expect(now[i]).toBe(r));
    expect(now.length).toBe(was.length + 1);
  });

  const update = (n: number, k = 1) => said(n, "you", Array.from({ length: k }, (_, i) => `[observatory] PR merged #${n}${i}: Fix it on fix-${n}${i} (agent a${n}${i})`).join("\n"));

  it("folds a run of updates into one line over the latest, which stays the same line as more come", () => {
    const log = [said(1, "claude", "On it."), update(2, 3), update(3, 2), said(4, "claude", "All in.")];
    const now = rows(log).filter((r) => r.kind !== "time");
    expect(now.map((r) => r.kind)).toEqual(["said", "events", "event", "said"]);
    const run = now[1] as Extract<(typeof now)[number], { kind: "events" }>;
    expect(run.rows).toHaveLength(4);
    expect(now[2]).toMatchObject({ text: "#31 merged" });
    // One more: the same row, a line longer.
    const more = rows([...log.slice(0, 3), update(5)]).filter((r) => r.kind !== "time");
    expect(more[1]).toMatchObject({ key: run.key, kind: "events" });
    // Three are short enough to read as they are.
    expect(rows([said(1, "claude", "On it."), update(2, 3)]).filter((r) => r.kind !== "time").map((r) => r.kind)).toEqual(["said", "event", "event", "event"]);
  });

  it("ends in the typing bubble while it works", () => {
    expect(rows([said(1, "you", "Start it")], true).at(-1)?.kind).toBe("typing");
    expect(rows([said(1, "you", "Start it")]).some((r) => r.kind === "typing")).toBe(false);
  });
});

describe("a question on a terminal's screen", () => {
  it("is steady only once two reads in a row ask the same", () => {
    const read = seeing("none");
    const first = read(askUser, null);
    expect(first.ask?.kind).toBe("question");
    expect(first.steady).toBe(false);
    expect(read(askUser, first).steady).toBe(true);
    expect(read(codexApproval, read(askUser, first)).steady).toBe(false);
  });

  it("reads no live line where none is drawn", () => {
    expect(seeing("none")(askUser, null).live).toBeNull();
  });
});

describe("a tab out of sight", () => {
  it("hears nothing and keeps what it showed, then catches up once as it wakes", () => {
    const subs = new Set<() => void>();
    const store = { v: 1, set: (v: number) => ((store.v = v), subs.forEach((f) => f())) };
    const gate = makeGate();
    let drawn = 0;
    const off = gate.hear((fn) => (subs.add(fn), () => void subs.delete(fn)), () => drawn++);
    const last = { current: null };
    const read = () => through(gate, last, () => store.v);
    expect(read()).toBe(1);
    store.set(2);
    expect([drawn, read()]).toEqual([1, 2]);
    gate.set(false);
    store.set(3);
    store.set(4);
    expect([drawn, read()]).toEqual([1, 2]);
    gate.set(true);
    expect([drawn, read()]).toEqual([2, 4]);
    off();
    expect(subs.size).toBe(0);
  });

  it("reads once even when it's asleep from the start", () => {
    expect(through(makeGate(false), { current: null }, () => 7)).toBe(7);
  });
});
