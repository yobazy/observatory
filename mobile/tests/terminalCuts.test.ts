// The width read off a real capture of Claude Code, as from a server that sends
// no size, wherever the output kept starts and stops.
import { describe, expect, it } from "vitest";
// @ts-expect-error node's own: the app has no types for it.
import { readFileSync } from "node:fs";
import { guessSize } from "@/nebula/terminalAsk";

const capture = (name: string) => new Uint8Array(readFileSync(`../tests/fixtures/${name}.bin`));

describe("the width a real capture was drawn at", () => {
  it("is the one read once a rule is in, and a paragraph that wraps never makes it unknown", () => {
    const all = capture("claude-prompts-fullscreen-114x37");
    for (const from of [0, 2_503, 20_000]) {
      const read: (number | null)[] = [];
      for (let to = from + 300; to <= all.length; to += 211) read.push(guessSize(all.subarray(from, to)).cols);
      const first = read.indexOf(114);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(new Set(read.slice(first))).toEqual(new Set([114]));
    }
  });

  it("is never refused where it's known some other way", () => {
    for (const [name, cols] of [["claude-prompts-fullscreen-114x37", 114], ["claude-tall-fullscreen-120x40", 120], ["claude-mcp-prompt-120x40", 120], ["claude-mcp-prompt-220x60", 220]] as const) {
      const all = capture(name);
      for (let to = 300; to <= all.length; to += 211) expect(guessSize(all.subarray(0, to)).takes(cols), `${name} to ${to}`).toBe(true);
    }
  });
});
