import { describe, expect, it } from "vitest";
import { PAST_END, ThreadReads, inLanes, TAIL } from "@/nebula/decisionReads";
import { conn } from "@/nebula/conns";
import type { Entry } from "@shared/nebula/transcript";
import { agent } from "./fixtures";
import { machines, said, settle } from "./hostSim";

// The Decisions tab's reads (S83, after S84's hang): a thread's newest
// messages only, then only what came since, through the real connection to
// a fake machine.
const card = (title: string) => `**${title}**\n\n**Needs you**\n1. Call the release?  A Nova · B Atlas\n\n**🟠 Keep open:** waiting on 1.`;
const steps = (n: number): Entry => ({ n, kind: "steps", text: "", at: n, steps: [{ tool: "Bash", target: "x".repeat(5_000) }] as Entry["steps"] });

/** A long thread: `turns` of a prompt, a run of big steps and a reply, the last a card. */
function longLog(turns: number, last = "Release notes are drafted.") {
  const out: Entry[] = [];
  for (let t = 0; t < turns; t++) {
    out.push(said(out.length, `step ${t}`));
    out.push(steps(out.length));
    out.push(said(out.length, t === turns - 1 ? card(last) : `done ${t}`, "claude"));
  }
  return out;
}

const a1 = agent("agent-1", "w1");
const readsOn = () => new ThreadReads((hostId, a, from, win) => conn(hostId).readTranscript(a, from, win));

/** Read once while the machine answers. */
async function read(m: ReturnType<typeof machines>, r: ThreadReads, a = a1, changed = true) {
  const p = r.waiting("mac", "mac/agent-1", a, changed);
  await settle();
  await m.answer("mac");
  return p;
}

describe("what Decisions reads of a thread", () => {
  it("the first read asks only for the newest messages, and finds the card from them: a few KB where the log is hundreds", async () => {
    const m = machines("mac");
    m.cutsTail("mac");
    await m.up("mac", [a1]);
    const log = longLog(100);
    m.transcript("agent-1", log);
    const r = readsOn();
    const w = await read(m, r);
    expect(w?.card?.headline).toBe("Release notes are drafted.");
    // Past the end first: what the server is (once per machine), then the tail.
    const ask = { session: "s-agent-1", kind: "claude", last: TAIL, talk: true };
    expect(m.asked("mac", "thread_transcript").map((x) => x.args)).toEqual([
      { ...ask, from: PAST_END },
      { ...ask, from: null },
    ]);
    expect(r.tails.get("mac")).toBe(true);
    const whole = JSON.stringify({ entries: log }).length;
    expect(m.transcriptBytes("mac")).toBeLessThan(whole / 50);
  });

  it("after that only what came since is asked for, and nothing new parses nothing again", async () => {
    const m = machines("mac");
    m.cutsTail("mac");
    await m.up("mac", [a1]);
    const log = longLog(20);
    m.transcript("agent-1", log);
    const r = readsOn();
    const first = await read(m, r);
    const before = m.transcriptBytes("mac");
    // Read again with nothing moved (a pull, the tab coming on screen).
    const again = await read(m, r, a1, false);
    expect(m.asked("mac", "thread_transcript").at(-1)?.args.from).toBe(log.length);
    expect(m.transcriptBytes("mac") - before).toBeLessThan(100);
    // The same card, not parsed again.
    expect(again).toBe(first);
  });

  it("a status change asks from the newest message held, and a new card after it is found", async () => {
    const m = machines("mac");
    m.cutsTail("mac");
    await m.up("mac", [a1]);
    const log = longLog(20);
    m.transcript("agent-1", log);
    const r = readsOn();
    await read(m, r);
    const top = log.length - 1;
    m.transcript("agent-1", [...log, said(top + 1, "1 A"), steps(top + 2), said(top + 3, card("Shipped as Nova."), "claude")]);
    const w = await read(m, r, { ...a1, status_changed_at: 2000 });
    expect(m.asked("mac", "thread_transcript").at(-1)?.args.from).toBe(top);
    expect(w?.n).toBe(top + 3);
    expect(w?.card?.headline).toBe("Shipped as Nova.");
    expect(w?.asked).toBe("step 19");
  });

  it("more than the tail since the last read: what's read takes the place of what was held", async () => {
    const m = machines("mac");
    m.cutsTail("mac");
    await m.up("mac", [a1]);
    m.transcript("agent-1", longLog(5));
    const r = readsOn();
    await read(m, r);
    const more = longLog(30, "Thirty turns on.");
    m.transcript("agent-1", more);
    const w = await read(m, r, { ...a1, status_changed_at: 2000 });
    expect(w?.n).toBe(more.length - 1);
    expect(w?.card?.headline).toBe("Thirty turns on.");
  });

  it("a log started over (the message held last isn't where it was) is read afresh", async () => {
    const m = machines("mac");
    m.cutsTail("mac");
    await m.up("mac", [a1]);
    m.transcript("agent-1", longLog(10));
    const r = readsOn();
    await read(m, r);
    m.transcript("agent-1", longLog(2, "A fresh start."));
    const p = r.waiting("mac", "mac/agent-1", { ...a1, status_changed_at: 2000 }, true);
    for (let i = 0; i < 3; i++) {
      await settle();
      await m.answer("mac");
    }
    const w = await p;
    expect(m.asked("mac", "thread_transcript").at(-1)?.args.from).toBeNull();
    expect(w?.card?.headline).toBe("A fresh start.");
  });

  it("an older server, which sends everything from `from` on: its tail is found from the end back, never the whole log, then only what's new is read", async () => {
    const m = machines("mac");
    await m.up("mac", [a1]);
    const log = longLog(190);
    m.transcript("agent-1", log);
    const r = readsOn();
    const w = await read(m, r);
    expect(r.tails.get("mac")).toBe(false);
    expect(w?.card?.headline).toBe("Release notes are drafted.");
    // Nothing past the end, nothing 12 or 24 before it (570 entries), then 18.
    expect(m.asked("mac", "thread_transcript").map((x) => x.args.from)).toEqual([PAST_END, 588, 576, 552]);
    const whole = m.transcriptBytes("mac");
    expect(whole).toBeLessThan(JSON.stringify({ entries: log }).length / 20);
    const top = log.length - 1;
    m.transcript("agent-1", [...log, said(top + 1, "1 B"), steps(top + 2), said(top + 3, card("Shipped as Atlas."), "claude")]);
    const next = await read(m, r, { ...a1, status_changed_at: 2000 });
    expect(m.asked("mac", "thread_transcript").at(-1)?.args.from).toBe(top);
    expect(next?.card?.headline).toBe("Shipped as Atlas.");
    expect(m.transcriptBytes("mac") - whole).toBeLessThan(whole / 4);
  });
});

describe("an older server's tail", () => {
  it("with entries dropped from a long log's front, the end is known: one read of its last few", async () => {
    const m = machines("mac");
    await m.up("mac", [a1]);
    const log = longLog(200).map((e) => ({ ...e, n: e.n + 900 }));
    m.transcript("agent-1", log);
    const r = readsOn();
    const w = await read(m, r);
    expect(m.asked("mac", "thread_transcript").map((x) => x.args.from)).toEqual([PAST_END, 1488]);
    expect(w?.n).toBe(1499);
    expect(w?.card?.headline).toBe("Release notes are drafted.");
  });

  it("a short thread is read back to its start, its card found", async () => {
    const m = machines("mac");
    await m.up("mac", [a1]);
    m.transcript("agent-1", longLog(5));
    const r = readsOn();
    const p = r.waiting("mac", "mac/agent-1", a1, true);
    for (let i = 0; i < 10; i++) {
      await settle();
      await m.answer("mac");
    }
    const w = await p;
    expect(m.asked("mac", "thread_transcript").map((x) => x.args.from)).toEqual([PAST_END, 588, 576, 552, 504, 408, 216, 0]);
    expect(w?.card?.headline).toBe("Release notes are drafted.");
    expect(w?.asked).toBe("step 4");
  });
});

describe("how many reads go to a machine at once", () => {
  it("never more than its lanes, and none started once it's held (sending, or the app in the background)", async () => {
    let now = 0;
    let most = 0;
    const started: number[] = [];
    let hold = false;
    const gate: (() => void)[] = [];
    const run = inLanes([1, 2, 3, 4, 5, 6], 2, () => hold, async (i) => {
      started.push(i);
      most = Math.max(most, ++now);
      await new Promise<void>((res) => gate.push(res));
      now--;
    });
    await settle();
    expect(started).toEqual([1, 2]);
    gate.shift()!();
    await settle();
    expect(started).toEqual([1, 2, 3]);
    hold = true;
    while (gate.length) {
      gate.shift()!();
      await settle();
    }
    expect(await run).toBe(false);
    expect(started).toEqual([1, 2, 3]);
    expect(most).toBe(2);
  });

  it("one lane reads one at a time, all of them when nothing holds it", async () => {
    let now = 0;
    let most = 0;
    const done = await inLanes([1, 2, 3], 1, () => false, async () => {
      most = Math.max(most, ++now);
      await Promise.resolve();
      now--;
    });
    expect(done).toBe(true);
    expect(most).toBe(1);
  });
});
