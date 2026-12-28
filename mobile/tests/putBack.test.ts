import { beforeEach, describe, expect, it, vi } from "vitest";

// What you began outlives what happens round it: a line typed for one
// question never answers another, photos come back after the app closes, and
// a machine paired again is the same machine.
const disk = vi.hoisted(() => ({ text: null as string | null, gone: [] as string[] }));
vi.mock("react-native", () => ({ AppState: { addEventListener() {} }, Platform: { OS: "ios" }, StyleSheet: { create: (s: unknown) => s } }));
vi.mock("expo-file-system/legacy", () => ({ cacheDirectory: "file:///app-2/cache/", getInfoAsync: async (u: string) => ({ exists: !disk.gone.includes(u) }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { setItem: async (_: string, v: string) => void (disk.text = v), getItem: async () => disk.text } }));
vi.mock("@/api/keychain", () => ({ keychain: {} }));

import { pairedBefore, type Host } from "@/api/hosts";
import { answersStill } from "@/nebula/answerGate";
import { attach, resetAttachments, setUploader, unsentOf } from "@/nebula/attachments";
import { keepNow, startKeeping } from "@/nebula/keep";
import { outboxOf, replyDeliver, resetOutbox, retry, sendFromBox } from "@/nebula/outbox";
import { setDraft } from "@/nebula/drafts";
import { readAsk } from "@/nebula/terminalAsk";
import type { Picked } from "@/lib/media";
import { agent } from "./fixtures";
import { machines, settle } from "./hostSim";

const rule = "─".repeat(60);
const permission = (command: string, at = 1) => readAsk([rule, " Bash command", "", `   ${command}`, "", " Do you want to proceed?", ` ${at === 1 ? "❯" : " "} 1. Yes`, ` ${at === 2 ? "❯" : " "} 2. No`, "", " Esc to cancel"])!;

describe("a line typed for a question", () => {
  it("answers it with its mark moved, and nothing else that came up meanwhile", () => {
    const was = permission("ls");
    expect(answersStill(was, permission("ls", 2))).toBe(true);
    expect(answersStill(was, null)).toBe(false);
    expect(answersStill(was, { kind: "yesno", prompt: "Overwrite?", tail: [], yes: "y", no: "n" } as never)).toBe(false);
  });
  it("doesn't answer the same words over another command", () => {
    expect(answersStill(permission("ls"), permission("rm -r build"))).toBe(false);
  });
});

describe("your own answer to a question of Claude's", () => {
  const read = (name: string) => {
    const fs = (globalThis as unknown as { process: { getBuiltinModule(n: string): { readFileSync(p: string, e: string): string } } }).process.getBuiltinModule("node:fs");
    return readAsk(fs.readFileSync(`../tests/fixtures/claude-ask/${name}.txt`, "utf8").split("\n"))!;
  };
  it("is still for it once its line is open, when it reads as a menu", () => {
    const was = read("one");
    const now = read("one-own-row");
    expect([was.kind, now.kind]).toEqual(["question", "menu"]);
    expect(answersStill(was, now, true)).toBe(true);
    // Not when no choice opened a line, nor in another menu.
    expect(answersStill(was, now)).toBe(false);
    expect(answersStill(was, { kind: "menu", tail: ["Pick a branch", "main", "dev"] }, true)).toBe(false);
  });
});

describe("a y or n, or a line, over something that changed", () => {
  const yn = (over: string) => readAsk([over, "Continue? [y/N]"])!;
  it("isn't the one you read", () => {
    expect(yn("Publishing 1.0").kind).toBe("yesno");
    expect(answersStill(yn("Publishing 1.0"), yn("Publishing 1.0"))).toBe(true);
    expect(answersStill(yn("Publishing 1.0"), yn("Deleting the registry"))).toBe(false);
  });
  it("a commit message doesn't go into a password, and a clock ticking changes nothing", () => {
    const line = (...tail: string[]) => ({ kind: "text", tail }) as never;
    expect(answersStill(line("Commit message:"), line("Password:"))).toBe(false);
    expect(answersStill(line("Waiting 12s", "Commit message:"), line("Waiting 13s", "Commit message:"))).toBe(true);
  });
});

const a1 = agent("agent-1", "w1");
const photo = (name: string): Picked => ({ uri: `file:///app-2/cache/ImagePicker/${name}`, name, kind: "image", size: 9 });

describe("photos when the app closes", () => {
  beforeEach(() => {
    resetAttachments();
    resetOutbox();
    disk.text = null;
    disk.gone = [];
  });
  const reopen = async () => {
    await keepNow();
    resetAttachments();
    resetOutbox();
    await startKeeping(["pc"]);
  };

  it("still in the box go up again from this phone, and one iOS cleared away is left out", async () => {
    await machines("pc").up("pc", [a1]);
    setUploader(() => ({ done: new Promise(() => {}), cancel() {} }));
    await startKeeping(["pc"]);
    attach("pc", "agent-1", [photo("a.jpg"), photo("b.jpg")]);
    disk.gone = ["file:///app-2/cache/ImagePicker/b.jpg"];
    await reopen();
    // Not by a folder that's another after an update.
    expect(disk.text).toContain("cache:ImagePicker/a.jpg");
    expect(unsentOf("pc/agent-1").map((x) => [x.name, x.uri, x.state])).toEqual([["a.jpg", "file:///app-2/cache/ImagePicker/a.jpg", "uploading"]]);
  });

  it("in a message that hadn't gone are still its own, and go with it on Retry", async () => {
    const m = machines("pc");
    await m.up("pc", [a1]);
    m.drop("pc");
    await settle();
    setUploader(() => ({ done: Promise.resolve("/tmp/up/a.jpg"), cancel() {} }));
    setDraft("pc/agent-1", "look");
    attach("pc", "agent-1", [photo("a.jpg")]);
    sendFromBox("pc", "agent-1", replyDeliver("pc", a1), { after: -1 });
    await reopen();
    const [it] = outboxOf("pc", "agent-1");
    expect([it.state, it.error, it.attach.length]).toEqual(["failed", "The app closed before it went.", 1]);
    expect(unsentOf("pc/agent-1")).toEqual([]);
    await m.back("pc", [a1]);
    await m.answer("pc");
    expect(m.typed("pc")).toEqual([]);
    retry(it.id);
    await settle();
    await m.answer("pc");
    expect(m.typed("pc")[0][1]).toContain("/tmp/up/a.jpg");
  });
});

describe("a machine paired again", () => {
  const h = (id: string, address: string): Host => ({ id, name: id, address, token: "t", deviceId: null, pairedAt: 1 }) as Host;
  const list = [h("a", "one.example:7443"), h("b", "two.example:7443")];
  it("is the one it was, by where it was opened from or its address", () => {
    expect(pairedBefore(list, "moved.example:7443", "b")?.id).toBe("b");
    expect(pairedBefore(list, "ONE.example:7443")?.id).toBe("a");
    expect(pairedBefore(list, "three.example:7443")).toBeNull();
  });
});
