import { beforeEach, describe, expect, it, vi } from "vitest";

const sent: [string, string][] = [];
vi.mock("react-native", () => ({ AppState: { currentState: "active" } }));
vi.mock("@/nebula/screen", () => ({
  reply: async (a: { id: string }, text: string) => {
    sent.push([a.id, text]);
  },
}));
vi.mock("@/nebula/toast", () => ({ toast: () => {} }));
vi.mock("@/nebula/client", () => ({ errText: (e: unknown) => String(e) }));

import { flush, noteTurnEnded, sendToLead, waitingFor } from "@/nebula/leadOutbox";
import { setApp } from "@/nebula/store";
import { EMPTY } from "@/nebula/reducer";
import { agent } from "./fixtures";
import type { Agent } from "@shared/nebula/types";

const lead = (status: Agent["status"]) => agent("lead", "w1", { status });
const world = (a: ReturnType<typeof agent>) => setApp({ world: { ...EMPTY, loaded: true, agents: { [a.id]: a } } });
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("talking to a busy lead", () => {
  beforeEach(() => {
    sent.length = 0;
  });

  it("a lead at rest gets a message at once", async () => {
    const a = lead("finished");
    world(a);
    expect(await sendToLead(a, "how's the cart fix going?")).toBe("sent");
    expect(sent).toEqual([["lead", "how's the cart fix going?"]]);
  });

  it("while it works, messages wait, and go as one when its turn ends", async () => {
    const a = lead("running");
    world(a);
    expect(await sendToLead(a, "also check the tax line")).toBe("queued");
    expect(await sendToLead(a, "[observatory] the user merged #12 (your ASK)")).toBe("queued");
    await flush();
    expect(sent).toEqual([]);
    expect(waitingFor("lead")).toHaveLength(2);
    world({ ...a, status: "finished" });
    await settle();
    expect(sent).toEqual([["lead", "also check the tax line\n\n[observatory] the user merged #12 (your ASK)"]]);
    expect(waitingFor("lead")).toEqual([]);
  });

  it("a lead waiting on a prompt in its terminal doesn't get typing that would answer it", async () => {
    const a = lead("needs_feedback");
    world(a);
    expect(await sendToLead(a, "status?")).toBe("queued");
    await flush();
    expect(sent).toEqual([]);
    world({ ...a, status: "finished" });
    await settle();
    expect(sent).toEqual([["lead", "status?"]]);
  });

  it("a turn its log says has ended counts as rest, though nebula holds it at running for its subagents", async () => {
    const a = { ...agent("held", "w1", { status: "running" }), status_changed_at: 5_000 };
    world(a);
    expect(await sendToLead(a, "and the receipt?")).toBe("queued");
    noteTurnEnded("held", 9_000);
    await settle();
    expect(sent).toEqual([["held", "and the receipt?"]]);
  });
});
