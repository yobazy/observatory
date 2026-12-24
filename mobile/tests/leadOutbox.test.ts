import { describe, expect, it } from "vitest";
import { flush, noteTurnEnded, sendToLead, waitingFor } from "@/nebula/leadOutbox";
import { agent } from "./fixtures";
import { noteTranscript, outboxOf, restoreUnsent, retry, timing, unsentItems } from "@/nebula/outbox";
import { machines, said } from "./hostSim";
import type { Agent } from "@shared/nebula/types";

// S77's outbox, now the phone's outbox (S84), through the real connection
// to a fake machine: what reaches the lead's terminal is what it typed.
const lead = (status: Agent["status"]) => agent("lead", "w1", { status });

describe("talking to a busy lead", () => {
  it("a lead at rest gets a message at once", async () => {
    const m = machines("pc");
    const a = lead("finished");
    await m.up("pc", [a]);
    expect(await sendToLead("pc", a, "how's the cart fix going?")).toBe("sent");
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["lead", "how's the cart fix going?"],
      ["lead", "\r"],
    ]);
  });

  it("a fresh thread past its boot, as the assistant waits for its first text (S97), gets a message at once; one just started waits", async () => {
    const m = machines("pc");
    // The fake machines' clock reads 1,000,000 ms.
    const booted = agent("lead", "w1", { status: "fresh", status_changed_at: 1_000_000 - 60_000 });
    await m.up("pc", [booted]);
    expect(await sendToLead("pc", booted, "what's waiting on me?")).toBe("sent");
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["lead", "what's waiting on me?"],
      ["lead", "\r"],
    ]);
    const m2 = machines("mac");
    const booting = agent("lead2", "w1", { status: "fresh", status_changed_at: 1_000_000 - 5_000 });
    await m2.up("mac", [booting]);
    expect(await sendToLead("mac", booting, "hello")).toBe("queued");
  });

  it("asked the same thing again from Home, the earlier copy doesn't take the new one away before its Enter", async () => {
    const m = machines("pc");
    const a = lead("finished");
    await m.up("pc", [a]);
    const before = [said(3, "how is it going?"), said(4, "Fine.", "claude")];
    m.transcript("lead", before);
    await sendToLead("pc", a, "how is it going?");
    // Its chat opens and reads the log between the words and the Enter.
    const { wait } = timing;
    timing.wait = async (ms) => (noteTranscript("pc", "lead", before), wait(ms));
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["lead", "how is it going?"],
      ["lead", "\r"],
    ]);
    noteTranscript("pc", "lead", [...before, said(5, "how is it going?")]);
    expect(outboxOf("pc", "lead")).toEqual([]);
  });

  it("asked again while it's busy, the app closed before it went: Retry sends the words and the Enter", async () => {
    const m = machines("pc");
    const a = lead("running");
    await m.up("pc", [a]);
    const before = [said(3, "how is it going?"), said(4, "Fine.", "claude")];
    await sendToLead("pc", a, "how is it going?");
    const kept = unsentItems();
    const again = machines("pc");
    restoreUnsent(kept);
    await again.up("pc", [lead("finished")]);
    again.transcript("lead", before);
    const { wait } = timing;
    timing.wait = async (ms) => (noteTranscript("pc", "lead", before), wait(ms));
    retry(outboxOf("pc", "lead")[0].id);
    await again.answer("pc");
    expect(again.typed("pc")).toEqual([
      ["lead", "how is it going?"],
      ["lead", "\r"],
    ]);
  });

  it("while it works, messages wait, and go as one when its turn ends", async () => {
    const m = machines("pc");
    const a = lead("running");
    await m.up("pc", [a]);
    expect(await sendToLead("pc", a, "also check the tax line")).toBe("queued");
    expect(await sendToLead("pc", a, "[observatory] the user merged #12 (your ASK)")).toBe("queued");
    await flush();
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([]);
    expect(waitingFor("pc", "lead")).toHaveLength(2);
    m.world("pc", [{ ...a, status: "finished" }]);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["lead", "\x1b[200~also check the tax line\n\n[observatory] the user merged #12 (your ASK)\x1b[201~"],
      ["lead", "\r"],
    ]);
    expect(waitingFor("pc", "lead")).toEqual([]);
  });

  it("a lead waiting on a prompt in its terminal doesn't get typing that would answer it", async () => {
    const m = machines("pc");
    const a = lead("needs_feedback");
    await m.up("pc", [a]);
    expect(await sendToLead("pc", a, "status?")).toBe("queued");
    await flush();
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([]);
    m.world("pc", [{ ...a, status: "finished" }]);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["lead", "status?"],
      ["lead", "\r"],
    ]);
  });

  it("a turn its log says has ended counts as rest, though nebula holds it at running for its subagents", async () => {
    const m = machines("pc");
    const a = { ...agent("held", "w1", { status: "running" }), status_changed_at: 5_000 };
    await m.up("pc", [a]);
    expect(await sendToLead("pc", a, "and the receipt?")).toBe("queued");
    noteTurnEnded("pc", "held", 9_000);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["held", "and the receipt?"],
      ["held", "\r"],
    ]);
  });

  it("each machine's lead has its own queue, though both are called lead", async () => {
    const m = machines("pc", "mac");
    await m.up("pc", [lead("finished")]);
    await m.up("mac", [lead("running")]);
    expect(await sendToLead("mac", lead("running"), "for the mac's lead")).toBe("queued");
    expect(await sendToLead("pc", lead("finished"), "for the pc's lead")).toBe("sent");
    await m.answer("pc");
    await m.answer("mac");
    expect(m.typed("pc")).toEqual([
      ["lead", "for the pc's lead"],
      ["lead", "\r"],
    ]);
    expect(m.typed("mac")).toEqual([]);
    expect(waitingFor("pc", "lead")).toEqual([]);
    expect(waitingFor("mac", "lead")).toEqual(["for the mac's lead"]);
    m.world("mac", [lead("finished")]);
    await m.answer("mac");
    expect(m.typed("mac")).toEqual([
      ["lead", "for the mac's lead"],
      ["lead", "\r"],
    ]);
  });
});
