import { beforeEach, describe, expect, it, vi } from "vitest";
import { setAssistantHome } from "@/nebula/assistant";
import { setApp, setLive } from "@/nebula/store";
import { homeLine, homeOf, saysOn } from "@/nebula/assistantHome";

const status = (over = {}) => ({ on: false, kept: false, agentId: null, why: null, home: null, ...over });
const pc = { id: "1", name: "pc" };
const mac = { id: "2", name: "MacBook" };

describe("where the assistant lives, in Settings", () => {
  it("is the machine that has it on, else the one the others name while it's away", () => {
    expect(homeOf([pc, mac], { 1: status({ on: true }), 2: status() }, () => true)).toBe(pc);
    expect(homeOf([pc, mac], { 1: undefined, 2: status({ home: "PC" }) }, (id) => id === "2")).toBe(pc);
    // pc is here and says it's off: what the Mac remembers is old.
    expect(homeOf([pc, mac], { 1: status(), 2: status({ home: "pc" }) }, () => true)).toBeNull();
    expect(homeOf([pc, mac], { 1: undefined, 2: status() }, (id) => id === "2")).toBeNull();
    // Back, and not asked yet: still its home. Too old a server to say: not.
    expect(homeOf([pc, mac], { 1: undefined, 2: status({ home: "pc" }) }, () => true)).toBe(pc);
    expect(homeOf([pc, mac], { 1: null, 2: status({ home: "pc" }) }, () => true)).toBeNull();
    // Moved to the Mac while pc was away: what pc last said is old.
    expect(homeOf([pc, mac], { 1: status({ on: true }), 2: status({ on: true }) }, (id) => id === "2")).toBe(mac);
  });

  it("says how it's doing, never that it's answering when it isn't", () => {
    const line = (thread: string | null, up = true, why: string | null = null) => homeLine({ name: "pc", up, thread: thread ? { status: thread as never, model: "sonnet" } : null, status: status({ on: true, why }) });
    expect(line("finished")).toEqual({ text: "Ready · Sonnet", bad: false });
    expect(line("running")).toEqual({ text: "Answering a question · Sonnet", bad: false });
    expect(line("terminated")).toEqual({ text: "Stopped", bad: true });
    expect(line("finished", false)).toEqual({ text: "pc can't be reached, so it can't answer", bad: true });
    expect(line(null)).toEqual({ text: "Starting", bad: false });
    expect(line(null, true, "Claude isn't signed in")).toEqual({ text: "Claude isn't signed in", bad: true });
  });
});

const net = vi.hoisted(() => ({ up: [] as string[], told: [] as string[] }));
// Its hooks' half, which needs React Native.
vi.mock("@/nebula/taskView", () => ({}));
vi.mock("@/nebula/fleet", () => ({}));
vi.mock("@/nebula/conns", () => ({
  ready: (id: string) => net.up.includes(id),
  conn: (id: string) => ({
    invoke: async (cmd: string, args: { prefs: { assistantOn: boolean } }) => {
      if (cmd === "write_desktop_prefs") net.told.push(`${id} ${args.prefs.assistantOn}`);
      return cmd === "assistant_status" ? status({ on: net.told.includes(`${id} true`) }) : null;
    },
  }),
}));

describe("moving the assistant off a machine that's been away since launch", () => {
  beforeEach(() => {
    net.up = ["2"];
    net.told = [];
    setApp({ hosts: [pc, mac] as never, live: {} });
    setLive("2", { prefs: { assistant: status({ home: "pc" }) } as never });
  });

  it("says it may still run there, turned off or moved", async () => {
    expect(await setAssistantHome(null)).toEqual({ ok: true, say: "pc can't be reached and may still run it, or take it back" });
    expect(net.told).toEqual(["2 false"]);
    setLive("2", { prefs: { assistant: status({ home: "pc" }) } as never });
    expect(await setAssistantHome("2")).toEqual({ ok: true, say: "pc can't be reached and may still run it, or take it back" });
  });

  it("goes on saying so when it's moved, then turned off, with pc gone since", async () => {
    const say = "pc can't be reached and may still run it, or take it back";
    setLive("1", { prefs: { assistant: status({ on: true }) } as never });
    expect(await setAssistantHome("2")).toEqual({ ok: true, say });
    // The Mac runs it now: its row and its chat, not what pc last said.
    const now = { 1: status({ on: true }), 2: status({ on: true }) };
    expect(saysOn([pc, mac], now, (id) => id === "2")).toBe(mac);
    expect(await setAssistantHome(null)).toEqual({ ok: true, say });
    // A server that never answered, but is where the Mac says it lives.
    setLive("1", { prefs: { assistant: null } as never });
    setLive("2", { prefs: { assistant: status({ home: "pc" }) } as never });
    expect(await setAssistantHome(null)).toEqual({ ok: true, say });
  });

  it("with both there, says plainly where it lives", async () => {
    net.up = ["1", "2"];
    setLive("1", { prefs: { assistant: status({ on: true }) } as never });
    expect(await setAssistantHome("2")).toEqual({ ok: true, say: "The assistant lives on MacBook now" });
  });
});
