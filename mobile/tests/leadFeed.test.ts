import { describe, expect, it } from "vitest";
import { chatItems, type ChatItem } from "@shared/nebula/projectChat";
import { askKey } from "@shared/nebula/leadActions";
import { leadFeed } from "@/nebula/leadFeed";

type Kind = "you" | "claude" | "steps" | "stopped";
const entries = (...rows: [Kind, string, number][]) => rows.map(([kind, text, at], n) => ({ n, kind, text, at }));

// A lead's transcript as the desktop's lead runner leaves it: the starting
// prompt, a task handed over, its START, the app's reports and the task's
// events, an ASK merge, and the user's answer.
const LEAD = entries(
  ["you", "You are the lead for the project shop. Your notes live in ~/.config/observatory/leads/shop.md.", 1000],
  ["you", "Fix the cart total rounding", 1010],
  ["claude", "On it.\n\nSTART fix-rounding: Round the cart total to cents. Run the checks, then open a PR.\nSTART fix-tax: Show tax on its own line.", 1020],
  ["you", "[observatory] started fix-rounding (agent a7)\n[observatory] queued fix-tax: 2 running, waiting for a slot", 1030],
  ["claude", "Started. I'll keep an eye on it.", 1040],
  [
    "you",
    "[observatory] PR opened #12: Fix rounding on fix-rounding (agent a7) https://github.com/o/shop/pull/12: ready\n[observatory] CI failed #12: Fix rounding on fix-rounding (agent a7): lint, test",
    1100,
  ],
  ["claude", "Lint failed; nudging it.\nNUDGE a7: run lint and push again", 1110],
  ["you", "[observatory] nudged a7\n[observatory] CI passed #12: Fix rounding on fix-rounding (agent a7): every check passed", 1200],
  ["claude", "Green now.\nASK merge #12: green, you asked for it\nASK archive a9: it said safe to close", 1210],
  ["you", "[observatory] refused ASK archive a9: a9 isn't in shop", 1220],
);

const agents = { a7: { status: "running" as const, archived: false }, a9: { status: "finished" as const, archived: false } };
const items = (e = LEAD, over: Partial<Parameters<typeof leadFeed>[0]> = {}): ChatItem[] =>
  chatItems(e, { leadId: "lead", ...leadFeed({ leadId: "lead", entries: e, agents, acts: true, now: 1_300_000, ...over }) });

describe("a lead's chat, worked out from its transcript", () => {
  it("a started task shows as a card under the reply whose START it was, on its PR step with its checks", () => {
    const all = items();
    const at = all.findIndex((i) => i.kind === "task" && i.task.branch === "fix-rounding");
    expect(all[at - 1]).toMatchObject({ kind: "pet", n: 2 });
    expect(all[at]).toMatchObject({ kind: "task", task: { branch: "fix-rounding", label: "PR #12", checks: { state: "passing", failing: [] }, agentId: "a7" } });
    // The card says it started, so its "Started" line doesn't.
    expect(all.some((i) => i.kind === "event" && i.text.startsWith("Started fix-rounding"))).toBe(false);
  });

  it("a queued task is on the Queued step, and failing checks name the checks", () => {
    const upTo = LEAD.slice(0, 6);
    const all = items(upTo);
    expect(all.filter((i) => i.kind === "task").map((i) => i.kind === "task" && [i.task.branch, i.task.label, i.task.checks])).toEqual([
      ["fix-rounding", "PR #12", { state: "failing", failing: ["lint", "test"] }],
      ["fix-tax", "queued", null],
    ]);
  });

  it("a task whose PR merged is on Merged, and one whose thread is archived is closed", () => {
    const merged = [...LEAD, { n: LEAD.length, kind: "you" as const, text: "[observatory] PR merged #12: Fix rounding on fix-rounding (agent a7): merged", at: 1300 }];
    expect(items(merged).find((i) => i.kind === "task")).toMatchObject({ task: { label: "merged", checks: null } });
    const closed = items(LEAD.slice(0, 4), { agents: { a7: { status: "finished", archived: true } } });
    expect(closed.find((i) => i.kind === "task")).toMatchObject({ task: { label: "closed" } });
    expect((closed.find((i) => i.kind === "task") as { task: { agentId?: string } }).task.agentId).toBeUndefined();
  });

  it("an ask the app took shows Yes and No under its reply; one it refused doesn't", () => {
    const asks = items().filter((i) => i.kind === "ask");
    expect(asks).toEqual([expect.objectContaining({ n: 8, at: 1210, ask: { kind: "ask", what: "merge", pr: 12, why: "green, you asked for it" }, done: null })]);
  });

  it("an ask is answered once the lead hears the user's answer, or once it's answered from this phone", () => {
    const said = [...LEAD, { n: LEAD.length, kind: "you" as const, text: "[observatory] the user merged #12 (your ASK)", at: 1250 }];
    expect(items(said).find((i) => i.kind === "ask")).toMatchObject({ done: "Answered" });
    const key = askKey("lead", 8, { kind: "ask", what: "merge", pr: 12, why: "green, you asked for it" }, 1210);
    expect(items(LEAD, { answeredHere: new Set([key]) }).find((i) => i.kind === "ask")).toMatchObject({ done: "Answered" });
    // An answer to an earlier ask of the same PR doesn't answer a later one.
    const before = [...LEAD.slice(0, 8), { n: 8, kind: "you" as const, text: "[observatory] the user said no to merging #12", at: 1205 }, { ...LEAD[8], n: 9 }];
    expect(items(before).find((i) => i.kind === "ask")).toMatchObject({ done: null });
  });

  it("an ask overtaken by its PR merging is done", () => {
    const merged = [...LEAD, { n: LEAD.length, kind: "you" as const, text: "[observatory] PR merged #12: Fix rounding on fix-rounding (agent a7): merged", at: 1300 }];
    expect(items(merged).find((i) => i.kind === "ask")).toMatchObject({ done: "#12 is merged" });
  });

  it("with the lead's actions off, its ASK lines aren't rows", () => {
    expect(items(LEAD, { acts: false }).some((i) => i.kind === "ask")).toBe(false);
  });

  it("a START refused once it was queued leaves its card at Didn't start", () => {
    const refused = [...LEAD.slice(0, 4), { n: 4, kind: "you" as const, text: "[observatory] refused START fix-tax: couldn't make the worktree", at: 1050 }];
    expect(items(refused).find((i) => i.kind === "task" && i.task.branch === "fix-tax")).toMatchObject({ task: { label: "failed" } });
  });
});
