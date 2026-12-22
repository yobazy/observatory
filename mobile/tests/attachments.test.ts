import { beforeEach, describe, expect, it } from "vitest";
import { attach, attachmentsOf, localCopy, remove, resetAttachments, retryAttachments, setUploader, unsentOf, type Upload } from "@/nebula/attachments";
import { editBack, outboxOf, replyDeliver, retry, sendFromBox } from "@/nebula/outbox";
import { draftOf, setDraft } from "@/nebula/drafts";
import type { Picked } from "@/lib/media";
import { agent } from "./fixtures";
import { machines, settle } from "./hostSim";

// Photos and videos into a reply from the phone: each goes up to the
// thread's machine, and its path goes in the reply box once it's there, as a
// drop on the Mac app's Read view puts one. Sent before they're up, the
// message waits for them.

/** A machine's uploads, answered by hand: what went up, and each one's finish. */
function uploads() {
  const calls: { hostId: string; name: string; fid?: string; thread: string | null; progress(sent: number, total: number): void; ok(path: string): void; no(e: Error): void; cancelled: boolean }[] = [];
  const up: Upload = (hostId, file, thread, progress) => {
    let ok!: (p: string) => void;
    let no!: (e: Error) => void;
    const done = new Promise<string>((res, rej) => ((ok = res), (no = rej)));
    const call = { hostId, name: file.name, fid: file.fid, thread, progress, ok, no, cancelled: false };
    calls.push(call);
    return { done, cancel: () => ((call.cancelled = true), no(new Error("Stopped"))) };
  };
  setUploader(up);
  return calls;
}

const photo = (name: string, size = 2_000_000): Picked => ({ uri: `file:///phone/tmp/${name}`, name, kind: "image", size });
const a1 = agent("agent-1", "w1");
const key = "pc/agent-1";

beforeEach(() => resetAttachments());

describe("photos attached to a reply", () => {
  it("go up all at once to the thread's own folder, show how far they've got, and land in the reply box as their paths", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const up = uploads();
    setDraft(key, "what's wrong here?");
    const [first, second] = attach("pc", "agent-1", [photo("IMG_0001.jpg"), photo("my shot.png")]);
    // All of them: with the phone locked, none can wait for the app to start it.
    expect(up.map((u) => [u.name, u.thread])).toEqual([
      ["IMG_0001.jpg", "agent-1"],
      ["my shot.png", "agent-1"],
    ]);
    expect(attachmentsOf([first.id, second.id]).map((a) => a.state)).toEqual(["uploading", "uploading"]);
    up[0].progress(500_000, 2_000_000);
    expect(attachmentsOf([first.id])[0]).toMatchObject({ sent: 500_000, total: 2_000_000 });
    up[0].ok("/tmp/observatory-uploads/agent-1/mj0abc-IMG_0001.jpg");
    await settle();
    expect(draftOf(key)).toBe("what's wrong here? /tmp/observatory-uploads/agent-1/mj0abc-IMG_0001.jpg");
    // Its thumbnail is the phone's own copy, not a download.
    expect(localCopy("/tmp/observatory-uploads/agent-1/mj0abc-IMG_0001.jpg")).toBe("file:///phone/tmp/IMG_0001.jpg");
    expect(up.map((u) => u.name)).toEqual(["IMG_0001.jpg", "my shot.png"]);
    // A name a shell would split is quoted, as a drop on the Mac quotes it.
    up[1].ok("/tmp/observatory-uploads/agent-1/mj0abd-my shot.png");
    await settle();
    expect(draftOf(key)).toBe("what's wrong here? /tmp/observatory-uploads/agent-1/mj0abc-IMG_0001.jpg '/tmp/observatory-uploads/agent-1/mj0abd-my shot.png'");
    expect(unsentOf(key)).toEqual([]);
  });

  it("wait while the machine is out of reach, and go once it's back", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    m.drop("pc");
    await settle();
    const up = uploads();
    const [a] = attach("pc", "agent-1", [photo("IMG_0002.jpg")]);
    expect(up).toEqual([]);
    expect(attachmentsOf([a.id])[0].state).toBe("waiting");
    await m.back("pc", [a1]);
    await settle();
    expect(up.map((u) => u.name)).toEqual(["IMG_0002.jpg"]);
  });

  it("one lost with the connection waits for it again; one the machine refused says why, and goes again on a tap", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const up = uploads();
    const [a] = attach("pc", "agent-1", [photo("IMG_0003.jpg")]);
    up[0].no(new Error("it's over 1 GB"));
    await settle();
    expect(attachmentsOf([a.id])[0]).toMatchObject({ state: "failed", error: "it's over 1 GB" });
    retryAttachments([a.id]);
    expect(up.length).toBe(2);
    m.drop("pc");
    await settle();
    up[1].no(new Error("network"));
    await settle();
    expect(attachmentsOf([a.id])[0].state).toBe("waiting");
  });

  it("a file over 1 GB never goes up, and says so", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const up = uploads();
    const [a] = attach("pc", "agent-1", [{ ...photo("long.mov"), kind: "video", size: 3 * 1024 ** 3 }]);
    expect(up).toEqual([]);
    expect(attachmentsOf([a.id])[0]).toMatchObject({ state: "failed", error: "long.mov is over 1 GB" });
  });

  it("× stops one going up, and nothing of it reaches the reply", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const up = uploads();
    const [a, b] = attach("pc", "agent-1", [photo("IMG_0004.jpg"), photo("IMG_0005.jpg")]);
    remove(a.id);
    await settle();
    expect(up[0].cancelled).toBe(true);
    // The other goes on.
    expect(up.map((u) => u.name)).toEqual(["IMG_0004.jpg", "IMG_0005.jpg"]);
    expect(unsentOf(key).map((x) => x.id)).toEqual([b.id]);
    expect(draftOf(key)).toBe("");
  });
});

describe("a reply sent while its photos are still going up", () => {
  it("waits as uploading, typing nothing, then goes with their paths after its words", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const up = uploads();
    attach("pc", "agent-1", [photo("IMG_0006.jpg")]);
    setDraft(key, "the button is cut off");
    const it = sendFromBox("pc", "agent-1", replyDeliver("pc", a1))!;
    expect(draftOf(key)).toBe("");
    // The photo is the message's now, not the box's.
    expect(unsentOf(key)).toEqual([]);
    expect(outboxOf("pc", "agent-1").map((i) => [i.state, i.step])).toEqual([["sending", "upload"]]);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([]);
    up[0].ok("/tmp/observatory-uploads/agent-1/mj0abe-IMG_0006.jpg");
    await settle();
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([
      ["agent-1", "the button is cut off /tmp/observatory-uploads/agent-1/mj0abe-IMG_0006.jpg"],
      ["agent-1", "\r"],
    ]);
    expect(outboxOf("pc", "agent-1")[0]).toMatchObject({ id: it.id, state: "sent", attach: [] });
    // Its path didn't also land in the box.
    expect(draftOf(key)).toBe("");
  });

  it("a reply may be only photos", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const up = uploads();
    attach("pc", "agent-1", [photo("IMG_0007.jpg")]);
    expect(sendFromBox("pc", "agent-1", replyDeliver("pc", a1))).not.toBeNull();
    up[0].ok("/tmp/observatory-uploads/agent-1/x-IMG_0007.jpg");
    await settle();
    await m.answer("pc");
    expect(m.typed("pc")[0]).toEqual(["agent-1", "/tmp/observatory-uploads/agent-1/x-IMG_0007.jpg"]);
  });

  it("a photo that won't go up fails the message; Retry sends the photo again, and Edit gives it back to the box", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    const up = uploads();
    attach("pc", "agent-1", [photo("IMG_0008.jpg")]);
    setDraft(key, "see this");
    const it = sendFromBox("pc", "agent-1", replyDeliver("pc", a1))!;
    up[0].no(new Error("the disk is full"));
    await settle();
    expect(outboxOf("pc", "agent-1")[0]).toMatchObject({ state: "failed", error: "IMG_0008.jpg didn't go up: the disk is full" });
    retry(it.id);
    expect(up.length).toBe(2);
    expect(outboxOf("pc", "agent-1")[0]).toMatchObject({ state: "sending", step: "upload" });
    up[1].no(new Error("the disk is full"));
    await settle();
    editBack(it.id);
    expect(outboxOf("pc", "agent-1")).toEqual([]);
    expect(draftOf(key)).toBe("see this");
    expect(unsentOf(key).map((a) => a.name)).toEqual(["IMG_0008.jpg"]);
  });
});
