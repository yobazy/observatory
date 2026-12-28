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

describe("picking a row reached by arrow keys", () => {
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
    await expect(answer("pc", a1, q, c)).rejects.toThrow(/^"Tasks" wasn't ticked\. Try again\.$/);
    expect(sent).toEqual(["\x1b[B"]);
  });

  it("the next tab's own list with its mark on the same row doesn't count: the question has to be the same", async () => {
    const { q, c } = tasks();
    // The form moved on: another question, its mark on its second row, also "Tasks".
    screens = [list("Chat"), list("Tasks").map((l) => (l.startsWith("Which tabs") ? "Which tabs should the Mac keep?" : l))];
    await expect(answer("pc", a1, q, c)).rejects.toThrow("wasn't ticked");
    expect(sent).toEqual(["\x1b[B"]);
  });

  it("a row the desktop's reader reads (the folder trust prompt) is guarded the same way", async () => {
    const trust = (yes: boolean) => [
      "─".repeat(60),
      " Accessing workspace:",
      "",
      " /Users/me/Programming/pixel-pets",
      "",
      " Is this a project you created or one you trust?",
      "",
      `${yes ? "  " : " ❯"} No, exit`,
      `${yes ? " ❯" : "  "} Yes, I trust this folder`,
      "",
      " Enter to confirm · Esc to cancel",
    ];
    const ask = readAsk(trust(false));
    if (ask?.kind !== "question") throw new Error("not read");
    const yes = ask.q.choices[1];
    screens = [trust(false), trust(true)];
    await answer("pc", a1, ask.q, yes);
    expect(sent).toEqual(["\x1b[B", "\r"]);
    sent = [];
    screens = [trust(false), trust(false)];
    await expect(answer("pc", a1, ask.q, yes)).rejects.toThrow(/"Yes, I trust this folder" wasn't ticked/);
    expect(sent).toEqual(["\x1b[B"]);
  });
});

describe("a Yes to a command", () => {
  const rule = "─".repeat(60);
  const permission = (command: string) => [rule, " Bash command", "", `   ${command}`, "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel"];
  const yes = (lines: string[]) => {
    const ask = readAsk(lines);
    if (ask?.kind !== "question") throw new Error("not read");
    return { q: ask.q, c: ask.q.choices[0] };
  };
  beforeEach(() => {
    sent = [];
  });
  it("goes to the one you read", async () => {
    const { q, c } = yes(permission("npm test"));
    screens = [permission("npm test")];
    await answer("pc", a1, q, c);
    expect(sent.join("")).toContain("1");
  });
  it("never to another that took its place under the same words", async () => {
    const { q, c } = yes(permission("npm test"));
    screens = [permission("rm -rf data")];
    await expect(answer("pc", a1, q, c)).rejects.toThrow("isn't asking that any more");
    expect(sent).toEqual([]);
  });
});
