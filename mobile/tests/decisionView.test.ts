import { describe, expect, it } from "vitest";
import { readCard } from "@shared/nebula/replycard";
import { waitingFrom, type Decision } from "@shared/nebula/waiting";
import { askLine, chipText, facetsOf, filtered, olderThanDay, recommendedOf, triage, DAY_MS, OLDER_MS } from "@/nebula/decisionView";
import { agent } from "./fixtures";

import m1028 from "../../tests/fixtures/moments/2026-10-28T03-25-11-311Z.json";
import m1029 from "../../tests/fixtures/moments/2026-10-29T10-27-18-608Z.json";
import m1109 from "../../tests/fixtures/moments/2026-11-09T02-45-31-665Z.json";
import m1109b from "../../tests/fixtures/moments/2026-11-09T23-41-14-769Z.json";

/** The desktop's real replies (tests/fixtures/moments), by moment. */
const MOMENTS: Record<string, { checks: { input?: { text?: string } }[] }> = {
  "2026-10-28T03-25-11-311Z": m1028,
  "2026-10-29T10-27-18-608Z": m1029,
  "2026-11-09T02-45-31-665Z": m1109,
  "2026-11-09T23-41-14-769Z": m1109b,
};
const moment = (name: string) => readCard(MOMENTS[name].checks.find((c) => /Needs you/.test(c.input?.text ?? ""))!.input!.text!);

describe("a Decisions card's chips", () => {
  it("say an option short, without its pick mark or markup, cut at a break when it's long", () => {
    const fresh = moment("2026-11-09T02-45-31-665Z");
    expect(fresh.asks[1].options.map((o) => chipText(o.label))).toEqual([
      { short: "idle over 2h and over 100k tokens", cut: false },
      { short: "any thread idle over 2h, as you first asked", cut: false },
    ]);
    expect(chipText(fresh.asks[3].options[1].label)).toEqual({ short: "a PR to nebula adding the hook to the ones it installs…", cut: true });
    expect(chipText(fresh.asks[0].options[0].label)).toEqual({ short: "a per-thread file at .observatory/state/<thread>.md in the checkout…", cut: true });
    // Long with no break: whole, for the chip's two lines to clamp.
    expect(chipText("merge it into main and push and then tag the release for everyone right away")).toEqual({ short: "merge it into main and push and then tag the release for everyone right away", cut: true });
    const invite = moment("2026-10-29T10-27-18-608Z");
    expect(chipText(invite.asks[0].options[1].label)).toEqual({ short: "poster tile (card takes the poster's colour…", cut: true });
  });

  it('drop a long option\'s "(Recommended — why)" and keep its first clause', () => {
    const card = readCard(
      "**Needs you**\n1. Rows with no currency?  A Fill it in from the account's default currency and flag the row in the import summary, so you can check it afterwards; nothing is blocked (Recommended — it never blocks an import) · B Reject the whole file\n2. Old importer?  A Remove it now · B Keep it one more release behind a setting (Recommended: two people still use it)",
    );
    expect(chipText(card.asks[0].options[0].label)).toEqual({ short: "Fill it in from the account's default currency and flag the row in the import summary…", cut: true });
    expect(chipText(card.asks[1].options[1].label)).toEqual({ short: "Keep it one more release behind a setting", cut: false });
    expect(chipText("today, my pick")).toEqual({ short: "today", cut: false });
  });
});

describe("a folded card's question", () => {
  it("is its bold lead alone when the rest is why, else the whole of it on one line", () => {
    const fresh = moment("2026-11-09T02-45-31-665Z");
    expect(askLine(fresh.asks[0].text)).toBe("**Where Fresh session keeps its state note.**");
    // Only the lead: nothing to cut.
    expect(askLine(fresh.asks[2].text)).toBe("**What happens to the old thread after Fresh session.**");
    expect(askLine("Where should the order\nsummary sit on **phones**?")).toBe("Where should the order summary sit on **phones**?");
    expect(askLine("**Ship** it today?")).toBe("**Ship** it today?");
  });
});

describe("the reply's own picks", () => {
  it("answer the card when every decision has one, however the reply marks them", () => {
    expect(recommendedOf(moment("2026-11-09T02-45-31-665Z"))).toEqual({ picks: { 1: "A", 2: "A", 3: "A", 4: "A" }, complete: true });
    // "My pick is in bold."
    expect(recommendedOf(moment("2026-11-09T23-41-14-769Z"))).toEqual({ picks: { 1: "B", 2: "A", 3: "A", 4: "B" }, complete: true });
  });

  it("only fill in when a decision has no pick or no options, and are none when it recommends nothing", () => {
    // "I'd go with **C**" for 1; 2 asks for a test on the phone, in words.
    expect(recommendedOf(moment("2026-10-29T10-27-18-608Z"))).toEqual({ picks: { 1: "C" }, complete: false });
    expect(recommendedOf(readCard("**Needs you**\n1. Ship?  A today · B Monday (recommended)\n2. Post?  A blog · B changelog"))).toEqual({ picks: { 1: "B" }, complete: false });
    expect(recommendedOf(moment("2026-10-28T03-25-11-311Z"))).toEqual({ picks: {}, complete: false });
  });
});

describe("the backlog", () => {
  const NOW = 10 * DAY_MS;
  const card = readCard("**Needs you**\n1. Ship?  A today · B Monday");
  const one = (hostId: string, id: string, project: string, ago: number, prompt = false): Decision => {
    const a = agent(id, "w1", { status: prompt ? "needs_feedback" : "finished", status_changed_at: NOW - ago });
    const w = prompt ? { agent: a, prompt: true, said: "", n: -1, card: null, asked: "", earlier: [] } : waitingFrom(a, [{ n: 1, kind: "claude", text: "**Needs you**\n1. Ship?  A today · B Monday" }])!;
    return { hostId, hostName: hostId, key: `${hostId}/${id}`, agent: a, project: { id: project, name: project }, id: `${hostId}/${id}:1`, w } as unknown as Decision;
  };
  const list = [
    one("mac", "prompt-old", "garden", 2 * DAY_MS, true),
    one("pc", "new", "garden", 20 * 60_000),
    one("pc", "five-hours", "tools", 5 * 3600_000),
    one("mac", "two-days", "garden", 2 * DAY_MS),
    one("pc", "edge", "garden", OLDER_MS),
  ];

  it("waits now: prompts however old, and cards from the last few hours; the rest is older, each in the list's order", () => {
    expect(card.asks).toHaveLength(1);
    const { fresh, older } = triage(list, NOW);
    expect(fresh.map((d) => d.agent.id)).toEqual(["prompt-old", "new", "edge"]);
    expect(older.map((d) => d.agent.id)).toEqual(["five-hours", "two-days"]);
  });

  it("puts away only cards older than a day, never a prompt", () => {
    expect(olderThanDay(list, NOW).map((d) => d.agent.id)).toEqual(["two-days"]);
  });

  it("filters by project and by machine, with chips only where there's a choice", () => {
    const nameOf = (d: Decision) => d.project?.name ?? null;
    expect(facetsOf(list, nameOf)).toEqual({
      projects: [
        { key: "garden", label: "garden", count: 4 },
        { key: "tools", label: "tools", count: 1 },
      ],
      machines: [
        { key: "pc", label: "pc", count: 3 },
        { key: "mac", label: "mac", count: 2 },
      ],
    });
    expect(filtered(list, { project: "garden", hostId: "mac" }, nameOf).map((d) => d.agent.id)).toEqual(["prompt-old", "two-days"]);
    expect(filtered(list, { project: null, hostId: null }, nameOf)).toHaveLength(5);
    expect(facetsOf(list.filter((d) => d.hostId === "pc" && d.project?.name === "garden"), nameOf)).toEqual({ projects: [], machines: [] });
  });
});
