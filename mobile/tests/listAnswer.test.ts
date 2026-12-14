import { beforeEach, describe, expect, it, vi } from "vitest";

// A terminal that shows each screen in turn as it's read (the last one
// stays), and keeps the keys sent to it.
let screens: string[][] = [];
let sent: string[] = [];
vi.mock("@/nebula/client", () => ({
  conn: () => ({
    tailOutput: async () => {
      const lines = screens.length > 1 ? screens.shift()! : screens[0];
      const data = new TextEncoder().encode(lines.join("\r\n"));
      return { end_seq: data.length, data };
    },
    sendInput: async (_ref: unknown, d: string) => void sent.push(d),
  }),
}));

import { answer } from "@/nebula/screen";
import { readAsk } from "@/nebula/terminalAsk";
import { agent } from "./fixtures";

const list = (at: string) => [
  "Which tabs should the phone keep?",
  "",
  ...["Chat", "Tasks", "Other"].map((t) => `${t === at ? "❯" : " "} ☐ ${t}`),
  "",
  "  Next",
  "↑/↓ to navigate · space to toggle · esc to cancel",
];
const a1 = agent("a1", "w1", { alive: true, name: "Duet study" } as never);
const tasks = () => {
  const ask = readAsk(list("Chat"));
  if (ask?.kind !== "question") throw new Error("not read");
  return { q: ask.q, c: ask.q.choices.find((c) => c.label === "Tasks")! };
};

describe("ticking a row of a list the phone reads itself", () => {
  beforeEach(() => {
    sent = [];
  });

  it("sends the arrows, sees the mark on the row tapped, then ticks it", async () => {
    const { q, c } = tasks();
    screens = [list("Chat"), list("Tasks")];
    await answer("pc", a1, q, c);
    expect(sent).toEqual(["\x1b[B", " "]);
  });

  it("when the mark lands on another row, it presses nothing more and says it couldn't", async () => {
    const { q, c } = tasks();
    // The arrow was taken, but a row came in above: the mark is on Chat again.
    screens = [list("Chat"), list("Chat")];
    await expect(answer("pc", a1, q, c)).rejects.toThrow(/Couldn't reach "Tasks"/);
    expect(sent).toEqual(["\x1b[B"]);
  });
});
