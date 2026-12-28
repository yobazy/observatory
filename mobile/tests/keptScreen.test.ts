// A waiting thread whose CLI draws full screen: its question was drawn longer
// ago than the end of its output reaches, so the card showed a few loose words
// of it, or "Its terminal isn't running" (screen.ts, @shared screenKept.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeBase64 } from "@/lib/base64";
import recorded from "../../tests/fixtures/claude-prompts-fullscreen-114x37.bin?inline";

const all = decodeBase64(recorded.split(",")[1]);
const enc = (s: string) => new TextEncoder().encode(s);
const join = (...parts: Uint8Array[]) => {
  const to = new Uint8Array(parts.reduce((len, p) => len + p.length, 0));
  parts.reduce((at, p) => (to.set(p, at), at + p.length), 0);
  return to;
};
/** The dot beside a waiting command, blinking on: all a day's wait prints. */
const blink = enc("\x1b[21;1H \x1b[21;1H\x1b[38;2;168;168;168m\xb7\x1b[m\x1b[34;2H".repeat(2_000));

let out: Uint8Array;
/** Where what nebula still holds of it starts. */
let base = 0;
let older = false;
let redraw: Uint8Array | null = null;
let asked: unknown[] = [];
let sent: string[] = [];
vi.mock("@/nebula/client", () => ({
  conn: () => ({
    tailOutput: async (_ref: unknown, max: number) => ({ cols: 114, rows: 37, end_seq: out.length, data: out.slice(Math.max(base, out.length - max)) }),
    sendInput: async (_ref: unknown, d: string) => void sent.push(d),
    invoke: async (cmd: string, args: unknown) => {
      if (older) throw new Error(`${cmd} is not available on the web yet.`);
      asked.push(args);
      const data = btoa(Array.from(out.slice(base), (b) => String.fromCharCode(b)).join(""));
      const got = { cols: 114, rows: 37, end_seq: out.length, data };
      // nebula makes the CLI draw again when its start is gone.
      const again = redraw;
      if (again) setTimeout(() => (out = join(out, again)), 100);
      return got;
    },
  }),
}));

import { answer, readScreen } from "@/nebula/screen";
import { readAsk } from "@/nebula/terminalAsk";
import { agent } from "./fixtures";

let n = 0;
let waits = agent("a", "w1");
const ask = async () => {
  const lines = await readScreen("mac", waits);
  return lines && readAsk(lines);
};

describe("a full-screen CLI's prompt, drawn before the end of its output", () => {
  beforeEach(() => {
    [out, base, older, redraw, asked, sent] = [join(all, blink), 0, false, null, [], []];
    waits = agent(`a${n++}`, "w1", { alive: true, status: "needs_feedback" });
  });

  it("comes up as its choices, with all of the output asked for once", async () => {
    for (let i = 0; i < 3; i++) {
      const got = await ask();
      expect(got?.kind === "question" && got.q.choices.map((c) => c.label)).toEqual(["Yes", "No"]);
      out = join(out, blink.slice(0, 5_000));
    }
    expect(asked).toEqual([{ session: { Agent: waits.id }, end: 48_000 }]);
  });

  it("when nebula has lost its start, is read from the CLI's new drawing, not shown as loose words first", async () => {
    base = all.length;
    redraw = join(enc("\x1b[2J\x1b[H"), all);
    expect((await ask())?.kind).toBe("question");
  });

  it("is answered after a fresh look at all of it", async () => {
    const got = await ask();
    if (got?.kind !== "question") throw new Error("not read");
    await answer("mac", waits, got.q, got.q.choices[0]);
    expect(sent).toEqual(["1"]);
    expect(asked).toHaveLength(2);
  });

  it("from an older Observatory, is said to be unreadable: an empty screen, not loose words or no terminal", async () => {
    older = true;
    expect(await readScreen("mac", waits)).toEqual([]);
    expect(await readScreen("mac", { ...waits, alive: false })).toBeNull();
  });

  it("a thread at work is read by its end alone", async () => {
    await readScreen("mac", { ...waits, status: "running" });
    expect(asked).toEqual([]);
  });
});
