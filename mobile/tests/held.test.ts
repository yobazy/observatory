import { beforeEach, describe, expect, it } from "vitest";
import { adopt, again, attach, claim, attachmentsOf, moveForm, formKey, allUp, resetAttachments, setUploader, TRIES, unsentOf, type Upload } from "@/nebula/attachments";
import { cancel, editBack, enqueue, noteTranscript, outboxOf, replyDeliver, restoreUnsent, resetOutbox, retry, sendFromBox, TEND_MS, unsentItems } from "@/nebula/outbox";
import { leadDeliver } from "@/nebula/leadOutbox";
import { outWords } from "@/nebula/outWords";
import { forgetHolds, type HeldAsk, type HeldView } from "@/nebula/held";
import { draftOf, setDraft } from "@/nebula/drafts";
import { CutOff, sentWords, type Picked } from "@/lib/media";
import { agent } from "./fixtures";
import { machines, settle } from "./hostSim";

// A reply sent while its photos and videos are still going up is handed to
// its machine, which types it in once they're there, though the phone is
// locked by then (serve/held.rs). From the hand-over the phone never types it.

const clip = (name: string): Picked => ({ uri: `file:///phone/tmp/${name}`, name, kind: "video", size: 21_000_000 });
const a1 = agent("agent-1", "w1");
const key = "pc/agent-1";

function uploads() {
  const calls: { name: string; fid?: string; hostId: string; thread: string | null; ok(path: string): void; no(e: Error): void }[] = [];
  const up: Upload = (hostId, file, thread) => {
    let ok!: (p: string) => void;
    let no!: (e: Error) => void;
    const done = new Promise<string>((res, rej) => ((ok = res), (no = rej)));
    calls.push({ name: file.name, fid: file.fid, hostId, thread, ok, no });
    return { done, cancel: () => no(new Error("Stopped")) };
  };
  setUploader(up);
  return calls;
}

/** What `pc` holds, answered as serve/held.rs does. */
function holder(m: ReturnType<typeof machines>) {
  const book = new Map<string, { ask: HeldAsk; view: HeldView }>();
  const asks: HeldAsk[] = [];
  const answer = async () => {
    await m.respond("pc", "held_messages", (a) => (a.ids as string[]).flatMap((id) => book.get(id)?.view ?? []));
    await m.respond("pc", "hold_message", (a) => {
      const ask = a.message as HeldAsk;
      asks.push(ask);
      if (!book.has(ask.id)) book.set(ask.id, { ask, view: { id: ask.id, state: "waiting", text: ask.text, error: null, missing: ask.files.length } });
      return book.get(ask.id)!.view;
    });
    await m.respond("pc", "cancel_held_message", (a) => {
      const b = book.get(String(a.id))!;
      if (b.view.state === "waiting") b.view = { ...b.view, state: "cancelled" };
      return b.view;
    });
  };
  return {
    asks,
    /** Answer everything asked, over the moments that takes. */
    async go(rounds = 3) {
      for (let i = 0; i < rounds; i++) {
        await answer();
        await answer();
        m.advance(TEND_MS);
        await settle();
      }
      await answer();
    },
    say(change: Partial<HeldView>, n = asks.length - 1) {
      const b = book.get(asks[n].id)!;
      b.view = { ...b.view, ...change };
    },
  };
}

const state = () => outboxOf("pc", "agent-1").map((i) => [i.text, i.state, i.step]);

beforeEach(() => {
  resetAttachments();
  forgetHolds();
});

async function ready(...agents: ReturnType<typeof agent>[]) {
  const m = machines("pc");
  await m.up("pc", agents.length ? agents : [a1]);
  return { m, up: uploads(), pc: holder(m) };
}

describe("a reply sent with its video still going up", () => {
  it("is handed to the machine with its files' ids, and shown as sent once the machine says so: the phone types nothing", async () => {
    const { m, up, pc } = await ready();
    attach("pc", "agent-1", [clip("a.mov"), clip("b.mov")]);
    setDraft(key, "watch these");
    sendFromBox("pc", "agent-1", replyDeliver("pc", a1));
    await pc.go();
    expect(pc.asks).toEqual([{ id: expect.stringMatching(/^m/), agent: "agent-1", text: "watch these", files: [up[0].fid, up[1].fid], turn: false }]);
    expect(up[0].fid).not.toBe(up[1].fid);
    expect(state()).toEqual([["watch these", "sending", "upload"]]);
    expect(outWords(outboxOf("pc", "agent-1")[0], "pc")).toBe("Uploading · pc sends it, you can leave");

    // Both are up, which the phone may hear before the machine has typed it.
    up[0].ok("/tmp/observatory-uploads/agent-1/x-a.mov");
    up[1].ok("/tmp/observatory-uploads/agent-1/x-b.mov");
    pc.say({ missing: 0 });
    await pc.go();
    expect(state()).toEqual([["watch these", "sending", "away"]]);

    const text = "watch these /tmp/observatory-uploads/agent-1/x-a.mov /tmp/observatory-uploads/agent-1/x-b.mov";
    pc.say({ state: "sent", text });
    await pc.go();
    await m.answer("pc");
    expect(state()).toEqual([[text, "sent", null]]);
    expect(m.typed("pc")).toEqual([]);
    expect(draftOf(key)).toBe("");
    expect(unsentOf(key)).toEqual([]);
  });

  it("the thread's own copy settles it, though the phone hadn't heard yet", async () => {
    const { pc } = await ready();
    const [a] = attach("pc", "agent-1", [clip("a.mov")]);
    setDraft(key, "watch this");
    sendFromBox("pc", "agent-1", replyDeliver("pc", a1), { after: 3 });
    await pc.go();
    noteTranscript("pc", "agent-1", [{ n: 4, kind: "you", text: "watch this /tmp/observatory-uploads/agent-1/x-a.mov", at: 0 } as never]);
    expect(state()).toEqual([]);
    expect(attachmentsOf([a.id])).toEqual([]);
  });

  it("what's said after it is handed over too, so it doesn't wait for the app", async () => {
    const { m, pc } = await ready();
    attach("pc", "agent-1", [clip("a.mov")]);
    sendFromBox("pc", "agent-1", replyDeliver("pc", a1));
    replyDeliver("pc", a1)("and be quick");
    await pc.go();
    await m.answer("pc");
    expect(pc.asks.map((a) => [a.text, a.files.length])).toEqual([
      ["", 1],
      ["and be quick", 0],
    ]);
    expect(m.typed("pc")).toEqual([]);
  });

  it("to a lead mid-turn, it's handed over for the end of its turn", async () => {
    const busy = { ...a1, status: "running" as const };
    const { pc } = await ready(busy);
    attach("pc", "agent-1", [clip("a.mov")]);
    setDraft(key, "for later");
    sendFromBox("pc", "agent-1", leadDeliver("pc", busy));
    await pc.go();
    expect(pc.asks.map((a) => [a.text, a.turn])).toEqual([["for later", true]]);
  });

  it("the connection lost at the hand-over, it's handed over again as the same message", async () => {
    const { m, pc } = await ready();
    attach("pc", "agent-1", [clip("a.mov")]);
    setDraft(key, "watch this");
    sendFromBox("pc", "agent-1", replyDeliver("pc", a1));
    // The machine got it, but the answer didn't come back.
    await m.respond("pc", "held_messages", () => []);
    m.drop("pc");
    await settle();
    await m.back("pc", [a1]);
    await settle();
    m.advance(TEND_MS);
    await pc.go();
    expect(new Set(pc.asks.map((a) => a.id)).size).toBe(1);
    expect(state()).toEqual([["watch this", "sending", "upload"]]);
    expect(m.typed("pc")).toEqual([]);
  });

  it("Cancel takes it back once the machine gives it up, words and files; one already going stays", async () => {
    const { pc } = await ready();
    const [a] = attach("pc", "agent-1", [clip("a.mov")]);
    setDraft(key, "watch this");
    const it = sendFromBox("pc", "agent-1", replyDeliver("pc", a1))!;
    await pc.go();
    cancel(it.id);
    expect(draftOf(key)).toBe("");
    await pc.go();
    expect(state()).toEqual([]);
    expect(draftOf(key)).toBe("watch this");
    expect(unsentOf(key).map((x) => x.id)).toEqual([a.id]);

    const again = sendFromBox("pc", "agent-1", replyDeliver("pc", a1))!;
    await pc.go();
    pc.say({ state: "sent", text: "watch this /tmp/x-a.mov" });
    cancel(again.id);
    await pc.go();
    expect(state()).toEqual([["watch this /tmp/x-a.mov", "sent", null]]);
    expect(draftOf(key)).toBe("");
  });

  it("the machine couldn't send it: Not sent with its reason; Retry sends it from the phone, once", async () => {
    const { m, up, pc } = await ready();
    attach("pc", "agent-1", [clip("a.mov")]);
    setDraft(key, "watch this");
    const it = sendFromBox("pc", "agent-1", replyDeliver("pc", a1))!;
    await pc.go();
    up[0].ok("/tmp/observatory-uploads/agent-1/x-a.mov");
    pc.say({ state: "failed", error: "Something is already typed in its input box." });
    await pc.go();
    expect(outboxOf("pc", "agent-1")[0]).toMatchObject({ state: "failed", error: "Something is already typed in its input box." });
    retry(it.id);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["agent-1", "watch this /tmp/observatory-uploads/agent-1/x-a.mov"],
      ["agent-1", "\r"],
    ]);
  });

  it("a file the machine refuses takes the message back from it: Not sent, and Edit gives both back", async () => {
    const { up, pc } = await ready();
    attach("pc", "agent-1", [clip("a.mov")]);
    setDraft(key, "watch this");
    const it = sendFromBox("pc", "agent-1", replyDeliver("pc", a1))!;
    await pc.go();
    up[0].no(new Error("the disk is full"));
    await settle();
    await pc.go();
    expect(outboxOf("pc", "agent-1")[0]).toMatchObject({ state: "failed", error: "a.mov didn't go up: the disk is full", parcel: null });
    editBack(it.id);
    expect(draftOf(key)).toBe("watch this");
    expect(unsentOf(key).map((a) => a.name)).toEqual(["a.mov"]);
  });

  it("the app closed meanwhile, it goes on: the phone asks after the same message and sends nothing", async () => {
    const { m, pc } = await ready();
    attach("pc", "agent-1", [clip("a.mov")]);
    setDraft(key, "watch this");
    sendFromBox("pc", "agent-1", replyDeliver("pc", a1));
    await pc.go();
    const kept = JSON.parse(JSON.stringify(unsentItems()));
    resetOutbox();
    resetAttachments();
    pc.say({ state: "sent", text: "watch this /tmp/observatory-uploads/agent-1/x-a.mov" });
    restoreUnsent(kept);
    await pc.go();
    await m.answer("pc");
    expect(new Set(pc.asks.map((a) => a.id)).size).toBe(1);
    expect(state()).toEqual([["watch this /tmp/observatory-uploads/agent-1/x-a.mov", "sent", null]]);
    expect(m.typed("pc")).toEqual([]);
  });

  it("New task's goes by its machine even when its files are up, for a thread the phone hasn't been told of", async () => {
    const { m, up, pc } = await ready();
    const [a] = attach("pc", formKey("garden"), [clip("a.mov")]);
    up[0].ok("/tmp/observatory-uploads/x-a.mov");
    await settle();
    adopt([a.id], "a-new");
    const fresh = { id: "a-new", status: "fresh" as const, archived: false, status_changed_at: 0 };
    claim([a.id], enqueue("pc", fresh, "fix this", { policy: "now", via: "new", attach: [a.id] }).id);
    await pc.go();
    expect(pc.asks.map((x) => [x.agent, x.text, x.files])).toEqual([["a-new", "fix this", [up[0].fid]]]);
    expect(m.typed("pc")).toEqual([]);
  });

  it("an older machine that holds nothing gets it from the phone, once its files are up", async () => {
    const { m, up } = await ready();
    m.refuse("held_messages", "held_messages is not available on the web yet.");
    attach("pc", "agent-1", [clip("a.mov")]);
    setDraft(key, "watch this");
    sendFromBox("pc", "agent-1", replyDeliver("pc", a1));
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([]);
    up[0].ok("/tmp/observatory-uploads/agent-1/x-a.mov");
    await settle();
    await m.answer("pc");
    expect(m.typed("pc")[0]).toEqual(["agent-1", "watch this /tmp/observatory-uploads/agent-1/x-a.mov"]);
  });

  it("words already in the thread's box get only Enter on Retry, with a later message held for its files", async () => {
    const { m, pc } = await ready();
    m.hold("send_input:\r");
    const first = replyDeliver("pc", a1)("ship it", {});
    await m.answer("pc");
    await m.pass(16_000);
    expect(state()).toEqual([["ship it", "failed", null]]);
    m.release("send_input:\r");
    attach("pc", "agent-1", [clip("a.mov")]);
    setDraft(key, "then watch this");
    sendFromBox("pc", "agent-1", replyDeliver("pc", a1));
    await pc.go();
    expect(pc.asks.map((x) => x.text)).toEqual(["then watch this"]);
    retry(first.id);
    await m.answer("pc");
    await pc.go();
    expect(pc.asks.map((x) => x.text)).toEqual(["then watch this"]);
    expect(m.typed("pc").map(([, d]) => d)).toEqual(["ship it", "\r", "\r"]);
  });

  it("one for a thread removed since says so on an older machine too", async () => {
    const { m, up } = await ready();
    m.refuse("held_messages", "held_messages is not available on the web yet.");
    attach("pc", "agent-1", [clip("a.mov")]);
    setDraft(key, "watch this");
    sendFromBox("pc", "agent-1", replyDeliver("pc", a1));
    await m.answer("pc");
    m.world("pc", []);
    up[0].ok("/tmp/observatory-uploads/agent-1/x-a.mov");
    await settle();
    expect(state()).toEqual([["watch this", "failed", null]]);
    expect(outboxOf("pc", "agent-1")[0].error).toBe("That thread isn't there any more.");
  });

  it("messages held for a turn's end keep every one's files when they go as one", async () => {
    const busy = { ...a1, status: "running" as const };
    const { m, up } = await ready(busy);
    m.refuse("held_messages", "held_messages is not available on the web yet.");
    enqueue("pc", busy, "first", { policy: "turn" });
    attach("pc", "agent-1", [clip("a.mov")]);
    setDraft(key, "second");
    sendFromBox("pc", "agent-1", leadDeliver("pc", busy));
    await m.answer("pc");
    up[0].ok("/tmp/observatory-uploads/agent-1/x-a.mov");
    m.world("pc", [{ ...a1, status: "finished" }]);
    await settle();
    await m.answer("pc");
    expect(m.typed("pc")[0][1]).toContain("first\n\nsecond /tmp/observatory-uploads/agent-1/x-a.mov");
  });
});

describe("an upload cut off", () => {
  it("goes again on its own a few times, then says so", async () => {
    const { up } = await ready();
    const waits: number[] = [];
    let next: (() => void) | null = null;
    const real = again.later;
    again.later = (fn, ms) => (waits.push(ms), void (next = fn));
    try {
      const [a] = attach("pc", "agent-1", [clip("a.mov")]);
      for (let n = 0; n < TRIES; n++) {
        up[n].no(new CutOff("The network connection was lost."));
        await settle();
        expect(up.length).toBe(n + 1);
        next!();
      }
      expect(waits).toEqual([2_000, 4_000, 8_000, 16_000, 32_000]);
      up[TRIES].no(new CutOff("The network connection was lost."));
      await settle();
      expect(attachmentsOf([a.id])[0]).toMatchObject({ state: "failed", error: "The network connection was lost." });
    } finally {
      again.later = real;
    }
  });

  it("says how far it's got in its size's unit", () => {
    expect(sentWords(1_258_291, 22_020_096)).toBe("1.2 of 21 MB");
    expect(sentWords(1_258_291, 3_460_300)).toBe("1.2 of 3.3 MB");
    expect(sentWords(51_200, 409_600)).toBe("50 of 400 KB");
    expect(sentWords(0, 0)).toBe("");
  });
});

describe("photos in New task's form", () => {
  it("go up before there's a thread and stay in the form, not in a reply box", async () => {
    const { up } = await ready();
    const form = formKey("garden");
    const [a] = attach("pc", form, [clip("a.mov")]);
    expect(up[0].thread).toBeNull();
    const all = allUp([a.id]);
    up[0].ok("/tmp/observatory-uploads/x-a.mov");
    expect(await all).toEqual(["/tmp/observatory-uploads/x-a.mov"]);
    expect(draftOf(`pc/${form}`)).toBe("");
    expect(unsentOf(`pc/${form}`).map((x) => x.state)).toEqual(["done"]);
  });

  it("go up again on another machine, and the first machine's answer no longer counts", async () => {
    const m = machines("pc", "mac");
    await m.up("pc", [a1]);
    await m.up("mac", []);
    const up = uploads();
    const [a] = attach("pc", formKey("garden"), [clip("a.mov")]);
    moveForm(formKey("garden"), formKey("shop"), "mac");
    up[0].ok("/tmp/on-pc.mov");
    await settle();
    expect(up.map((u) => u.hostId)).toEqual(["pc", "mac"]);
    expect(up[1].fid).not.toBe(up[0].fid);
    expect(attachmentsOf([a.id])[0]).toMatchObject({ hostId: "mac", agentId: "new:shop", state: "uploading", path: null });
  });
});
