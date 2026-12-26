import { beforeEach, describe, expect, it, vi } from "vitest";

let opts: { onSent?: () => void; onFail?: () => void; onEdit?: () => void } = {};
let refuse = false;
vi.mock("@/nebula/leadOutbox", () => ({
  sendToLead: async (_h: string, _a: unknown, _t: string, o: typeof opts) => {
    opts = o;
    if (refuse) throw new Error("no room");
    return "queued";
  },
}));
import type { Agent } from "@shared/nebula/types";
import { addComment, clearComments, commentsOn, sendComments } from "@/nebula/previewComments";

const agent = { id: "agent-2", name: "agent-2" } as Agent;
const FILE = "/repo/home.html";
const pin = (note: string) => addComment("pc", FILE, { selector: "h1", tag: "h1", text: "Welcome" }, note);
const notes = () => commentsOn("pc", FILE).map((c) => c.note);

describe("comments pinned on a file", () => {
  beforeEach(() => {
    refuse = false;
    clearComments("pc", FILE);
    pin("bigger");
    pin("bluer");
  });

  it("are off the file once sent, and one pinned after stays", async () => {
    expect(await sendComments("pc", FILE, "page", agent)).toEqual({ how: "queued", n: 2 });
    expect(notes()).toEqual([]);
    pin("shorter");
    opts.onSent?.();
    expect(notes()).toEqual(["shorter"]);
  });

  it("come back first in line when it fails, and go again when Retry sends it", async () => {
    await sendComments("pc", FILE, "page", agent);
    pin("shorter");
    opts.onFail?.();
    expect(notes()).toEqual(["bigger", "bluer", "shorter"]);
    opts.onSent?.();
    expect(notes()).toEqual(["shorter"]);
  });

  it("come back once when the message is taken back to edit", async () => {
    await sendComments("pc", FILE, "page", agent);
    opts.onFail?.();
    opts.onEdit?.();
    expect(notes()).toEqual(["bigger", "bluer"]);
  });

  it("stay when the outbox won't take them", async () => {
    refuse = true;
    await expect(sendComments("pc", FILE, "page", agent)).rejects.toThrow("no room");
    expect(notes()).toEqual(["bigger", "bluer"]);
  });
});
