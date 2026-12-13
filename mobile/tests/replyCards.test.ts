import { describe, expect, it } from "vitest";
import { readCard } from "@shared/nebula/replycard";
import { answerableInline, answeredCards, cardWhy, eventLines, liveReply, picksLine, quickReplies, replyFor, sameAsks, togglePick } from "@/nebula/replyCards";
import { decisionsAcross, waitingFrom } from "@shared/nebula/waiting";
import { agent, project, worktree } from "./fixtures";

// Replies as agents write them in the desktop's card format (the desktop's
// tests/replycard.test.mjs reads the same ones).
const reply = `**Yes. The Read view already exists, so cards are a small step.**

✅ Read view exists · 🟠 nothing renders a card yet · ⚪ Codex only for now

Screenshot: \`/tmp/shots/reader-after.png\`

**Needs you**
1. Where should the card show?  A above the terminal · B inside Read only · C both
2. Should decision buttons send right away?  A send on tap · B fill the reply box

I'd pick **1A, 2B**.

**Details**
- The data side is done.

**🟠 Keep open:** waiting on 1 and 2.`;

const bulleted = `**Done.**

**Needs you (optional)**
- **Restart the Git plugin.** Obsidian still runs the old settings.
- **1. Vault on your phone?**
  - A: Obsidian Sync, the paid option
  - **B (free):** iCloud
  - C: Mac only
- **2. Keep the backup?** A: keep it · B: remove it`;

const e = (n: number, kind: string, text: string) => ({ n, kind, text });

describe("a reply's card on the phone", () => {
  it("taps pick one option per decision, change it, and take it back", () => {
    let p = togglePick({}, 2, "B");
    p = togglePick(p, 1, "A");
    expect(p).toEqual({ 1: "A", 2: "B" });
    p = togglePick(p, 2, "C");
    expect(p).toEqual({ 1: "A", 2: "C" });
    expect(togglePick(p, 1, "A")).toEqual({ 2: "C" });
  });

  it("the Send bar reads 1 A · 2 B in order, and sends what the desktop's answerText writes", () => {
    expect(picksLine({ 2: "B", 1: "A" })).toBe("1 A · 2 B");
    expect(picksLine({ 1: "A", 3: "decline" })).toBe("1 A · 3: decline");
    expect(replyFor({ 2: "B", 1: "A" }, "")).toBe("1 A, 2 B");
    expect(replyFor({ 2: "B", 1: "A" }, "and push when it's green")).toBe("1 A, 2 B. and push when it's green");
    expect(replyFor({ 1: "A", 2: "decline" }, "")).toBe("1 A\n2: decline");
  });

  it("a card shows what you answered it with, from your message after it", () => {
    const entries = [e(0, "you", "go"), e(1, "claude", reply), e(2, "steps", ""), e(3, "you", "1 A, 2 B. ship it"), e(4, "claude", bulleted), e(5, "you", "About your reply that starts \"Done.\"\n\n2: keep it for a week")];
    expect(answeredCards(entries)).toEqual({ 1: { 1: "A", 2: "B" }, 4: { 2: "keep it for a week" } });
  });

  it("only the latest reply, with nothing said after it, still takes taps", () => {
    expect(liveReply([e(0, "you", "go"), e(1, "claude", reply), e(2, "steps", "")])).toBe(1);
    expect(liveReply([e(0, "you", "go"), e(1, "claude", reply), e(2, "you", "1 A")])).toBe(-1);
    expect(liveReply([])).toBe(-1);
  });

  it("a lead's [observatory] lines aren't you speaking: its card stays live and unanswered", () => {
    const entries = [e(0, "claude", reply), e(1, "you", "[observatory] CI passed #12: Fix rounding on fix-rounding (agent a1): every check passed")];
    expect(liveReply(entries)).toBe(-1);
    expect(liveReply(entries, eventLines)).toBe(0);
    expect(answeredCards(entries, eventLines)).toEqual({});
    expect(eventLines(e(2, "you", "[observatory] started fix-rounding (agent a1)\nwhy did lint fail?"))).toBe(false);
  });

  it("a card asking one yes/no question gets quick buttons; lettered or open questions don't", () => {
    const ask = (needs: string) => quickReplies(readCard(`**Built it.**\n\n**Needs you**\n${needs}`));
    expect(ask("Shall I merge #12?").map((q) => q.text)).toEqual(["Go ahead", "Not yet"]);
    expect(ask("Merge #12 now that checks passed?").map((q) => q.text)).toEqual(["Go ahead", "Not yet"]);
    expect(ask("Does the header read right on your phone?").map((q) => q.text)).toEqual(["Yes", "No"]);
    expect(ask("Is it fine to keep the old route or not?").map((q) => q.text)).toEqual(["Yes", "No"]);
    expect(ask("Red header or blue?")).toEqual([]);
    expect(ask("Which branch should it go on?")).toEqual([]);
    expect(ask("Run `npm run dev` and look at the header.")).toEqual([]);
    expect(quickReplies(readCard(reply))).toEqual([]);
    // Said it's done: nothing to answer.
    expect(quickReplies(readCard("**Done.**\n\n**Needs you:** nothing.\n\n✅ Safe to close"))).toEqual([]);
  });

  it("Home answers a card in place only when it's short: up to three decisions of up to four short options", () => {
    expect(answerableInline(readCard(reply))).toBe(true);
    // A Needs you item with no options alongside the decisions: open it.
    expect(answerableInline(readCard(bulleted))).toBe(false);
    expect(answerableInline(readCard("**Needs you**\nShall I push it?"))).toBe(true);
    const four = Array.from({ length: 4 }, (_, i) => `${i + 1}. Pick?  A x · B y`).join("\n");
    expect(answerableInline(readCard(`**Needs you**\n${four}`))).toBe(false);
    expect(answerableInline(readCard("**Needs you**\n1. Name?  A a · B b · C c · D d · E e"))).toBe(false);
  });

  it("an answer goes only to the decisions as you saw them", () => {
    const was = readCard(reply);
    expect(sameAsks(was, readCard(reply), { 1: "A", 2: "B" })).toBe(true);
    const changed = readCard(reply.replace("C both", "C both, stacked"));
    expect(sameAsks(was, changed, { 1: "C" })).toBe(false);
    // A decision you didn't pick may change.
    expect(sameAsks(was, changed, { 2: "B" })).toBe(true);
    expect(sameAsks(was, readCard("**Done.**"), { 1: "A" })).toBe(false);
  });

  it("a waiting card's row says its headline, else its first decision", () => {
    expect(cardWhy(readCard(reply))).toBe("Yes. The Read view already exists, so cards are a small step.");
    expect(cardWhy(readCard("**Needs you**\n1. Ship **today**?  A yes · B no"))).toBe("Ship today?");
  });

  it("Decisions lists a thread on any machine whose reply asks you to decide, never an archived one", () => {
    const machine = (hostId: string, agents: ReturnType<typeof agent>[]) => ({
      hostId,
      name: hostId,
      world: { projects: { p1: project("p1", "shop") }, worktrees: { w1: worktree("w1", "p1") }, agents: Object.fromEntries(agents.map((a) => [a.id, a])) },
    });
    const asks = agent("asks", "w1", { status: "finished", status_changed_at: 500 });
    const done = agent("done", "w1", { status: "finished", status_changed_at: 400 });
    const pc = machine("pc", [asks, done]);
    const mac = machine("mac", [agent("asks", "w1", { status: "finished", archived: true }), agent("prompt", "w1", { status: "needs_feedback", status_changed_at: 300 })]);
    const found = new Map([
      ["pc/asks", waitingFrom(asks, [{ n: 1, kind: "claude", text: reply }])],
      ["pc/done", waitingFrom(done, [{ n: 1, kind: "claude", text: "**Done.**\n\n✅ Safe to close" }])],
      ["mac/asks", waitingFrom(asks, [{ n: 1, kind: "claude", text: reply }])],
    ]);
    const rows = decisionsAcross([pc, mac], found, new Set(), 1000);
    expect(rows.map((r) => r.key)).toEqual(["mac/prompt", "pc/asks"]);
    expect(decisionsAcross([pc, mac], new Map(), new Set(), 1000).map((r) => r.key)).toEqual(["mac/prompt"]);
  });
});
