import { describe, expect, it } from "vitest";
import { AnswerGate, askId, gateOf, observeScreen, HOLD_MS, TICK_MS } from "@/nebula/answerGate";
import { CONFIRM_MS, confirmSoon, readAsk } from "@/nebula/terminalAsk";

const rule = "─".repeat(60);
const permission = (command: string, at = 1) => [rule, " Bash command", "", `   ${command}`, "", " Do you want to proceed?", ` ${at === 1 ? "❯" : " "} 1. Yes`, ` ${at === 2 ? "❯" : " "} 2. No`, "", " Esc to cancel"];
const idOf = (lines: string[]) => askId(readAsk(lines)!);

describe("one answer per question", () => {
  it("takes no second answer while the first is on its way, nor once it went and the same prompt is still up", () => {
    const g = new AnswerGate();
    const id = idOf(permission("ls"));
    expect(g.begin(id, 0)).toBe(true);
    expect(g.begin(id, 10)).toBe(false);
    g.went(id, "Yes", 100);
    // Its own arrow keys moved the mark: still the same question.
    const moved = idOf(permission("ls", 2));
    g.see(moved);
    expect(g.begin(moved, 1_600)).toBe(false);
    expect(g.answered(moved, 1_600)).toBe("Yes");
  });

  it("a new prompt can be answered at once, the same words over another command too", () => {
    const g = new AnswerGate();
    g.begin(idOf(permission("ls")), 0);
    g.went(idOf(permission("ls")), "Yes", 0);
    const next = idOf(permission("rm -r build"));
    g.see(next);
    expect(g.answered(next, 1)).toBeNull();
    expect(g.begin(next, 1)).toBe(true);
  });

  it("one that failed can be tried again at once, and one that never landed after HOLD_MS", () => {
    const g = new AnswerGate();
    const id = idOf(permission("ls"));
    g.begin(id, 0);
    g.failed();
    expect(g.begin(id, 1)).toBe(true);
    g.went(id, "Yes", 1);
    expect(g.begin(id, HOLD_MS)).toBe(false);
    expect(g.begin(id, HOLD_MS + 1)).toBe(true);
  });

  it("a tick holds only a moment and doesn't say Sent: the form is still asking", () => {
    const g = new AnswerGate();
    g.begin("form", 0);
    g.went("form", "Chat", 0, true);
    expect(g.answered("form", 1)).toBeNull();
    expect(g.begin("form", TICK_MS - 1)).toBe(false);
    expect(g.begin("form", TICK_MS)).toBe(true);
  });
});

describe("a question that comes up while a thread works", () => {
  it("is looked at again soon, once, and so is the next one", () => {
    const soon = confirmSoon();
    expect(soon(["● Bash(ls)", "✻ Running… (3s)"])).toBeNull();
    expect(soon(permission("ls"))).toBe(CONFIRM_MS);
    expect(soon(permission("ls"))).toBeNull();
    expect(soon(permission("pwd"))).toBe(CONFIRM_MS);
    expect(soon(null)).toBeNull();
  });
});

it("accepts the same question again only after the terminal returned to ordinary output", () => {
  const gate = gateOf("host", "thread");
  const id = idOf(permission("ls"));
  const now = Date.now();
  gate.begin(id, now);
  gate.went(id, "Yes", now);
  observeScreen("host", "thread", null);
  observeScreen("host", "thread", permission("ls"));
  expect(gate.begin(id, now + 100)).toBe(false);
  observeScreen("host", "thread", ["Reading files…"]);
  expect(gate.begin(id, now + 200)).toBe(true);
});
