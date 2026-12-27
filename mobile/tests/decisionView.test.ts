import { describe, expect, it } from "vitest";
import { readCard } from "@shared/nebula/replycard";
import { waitingFrom, type Decision } from "@shared/nebula/waiting";
import { asRows, askFit, askLine, lineChars, chipText, chipTexts, optionText, facetsFor, facetsOf, filtered, mainOf, nextStay, olderThanDay, recommendedOf, swipeAct, swipeSide, triage, DAY_MS, OLDER_MS, SWIPE } from "@/nebula/decisionView";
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

  it("drop the whole mark of a pick with a reason after it, and keep a condition's (final review)", () => {
    for (const mark of ["(recommended — but slower)", "(recommended, unless you need X)", "(recommended; when in doubt)", "(recommended - only one that works)"])
      expect(chipText(`a hash ${mark}`)).toEqual({ short: "a hash", cut: false });
    expect(optionText("a hash (recommended, but only if the data is small)")).toBe("a hash (recommended, but only if the data is small)");
    expect(optionText("a hash (recommended only if the data is small)")).toBe("a hash (recommended only if the data is small)");
  });
});

describe("a folded card's question", () => {
  it("is the whole of it, its bold lead and the rest (the chip's two lines clamp it), on one line", () => {
    const fresh = moment("2026-11-09T02-45-31-665Z");
    expect(askLine(fresh.asks[0].text).startsWith("**Where Fresh session keeps its state note.** ")).toBe(true);
    expect(askLine("**Where the note lives.** Vault\nor repo?")).toBe("**Where the note lives.** Vault or repo?");
    expect(askLine("Where should the order\nsummary sit on **phones**?")).toBe("Where should the order summary sit on **phones**?");
    expect(askLine("**Ship** it today?")).toBe("**Ship** it today?");
  });

  it("keeps the real question when the lead and the why don't fit the lines there are (round 3)", () => {
    const q = "**Where the note lives.** Before a new thread starts, the old one writes a short note that the new one opens on. Should it go in the repo or the vault? Either works.";
    expect(askFit(q, 400)).toBe(askLine(q));
    expect(askFit(q, 80)).toBe("**Where the note lives.** Should it go in the repo or the vault?");
    expect(askFit(q, 50)).toBe("Should it go in the repo or the vault?");
    // No sentence asks: the whole, for the clamp.
    const real = moment("2026-11-09T02-45-31-665Z").asks[0].text;
    expect(askFit(real, 60)).toBe(askLine(real));
    // A question that is its lead stays as it is.
    expect(askFit("**Ship it today?** It's been through QA twice and the notes are written.", 20)).toBe("**Ship it today?** It's been through QA twice and the notes are written.");
    // Larger text holds fewer characters a line.
    expect(lineChars(350, 1.5, 4)).toBeLessThan(lineChars(350, 1, 4));
  });
});

describe("two options whose chips would read the same", () => {
  it("say their whole option instead, and only those", () => {
    const labels = ["Ship it today, with the new flag turned on for everyone at once", "Ship it today, with the new flag off until QA has had a look at it", "Wait"];
    expect(labels.slice(0, 2).map(chipText).map((c) => c.short)).toEqual(["Ship it today…", "Ship it today…"]);
    expect(chipTexts(labels)).toEqual([
      { short: "Ship it today, with the new flag turned on for everyone at once", cut: false },
      { short: "Ship it today, with the new flag off until QA has had a look at it", cut: false },
      { short: "Wait", cut: false },
    ]);
    // Letters alone don't collide.
    expect(chipTexts(["", ""])).toEqual([{ short: "", cut: false }, { short: "", cut: false }]);
  });
});

describe("how a question's options sit", () => {
  it("words sit side by side; a sentence among them gives each a row", () => {
    expect(asRows(chipTexts(["today", "Monday"]))).toBe(false);
    expect(asRows(chipTexts(["today", "after the release notes are written"]))).toBe(true);
  });
});

describe("a card's main button says what it sends", () => {
  const three = readCard("**Needs you**\n1. Ship?  A today · B Monday (recommended)\n2. Post?  A blog (my pick) · B changelog\n3. Tag?  A yes · B no");
  const two = readCard("**Needs you**\n1. Ship?  A today · B Monday (recommended)\n2. Post?  A blog (my pick) · B changelog");
  it("your picks, else the reply's when they answer it all (held), else Use its picks with how many, else a note alone", () => {
    expect(mainOf(two, { 1: "A" }, true)).toMatchObject({ kind: "send", label: "Send 1 A + note", a11y: "Send 1 A with your note" });
    expect(mainOf(two, {}, false)).toMatchObject({ kind: "hold", label: "Send ★ 1 B · 2 A", a11y: "Send its picks: 1 B, 2 A", picks: { 1: "B", 2: "A" } });
    expect(mainOf(three, {}, false)).toMatchObject({ kind: "fill", label: "Use its 2 ★ picks", picks: { 1: "B", 2: "A" } });
    expect(mainOf(readCard("**Needs you**\n1. Ship?  A today · B Monday"), {}, true)).toMatchObject({ kind: "send", label: "Send" });
    expect(mainOf(readCard("**Needs you**\n1. Ship?  A today · B Monday"), {}, false)).toBeNull();
  });
});

describe("a swipe", () => {
  /** A finger's way across, then let go at `vx`: the buzzes, and what it does. */
  const go = (way: number[], vx = 0, canRight = true) => {
    let side: ReturnType<typeof swipeSide> = null;
    let buzzes = 0;
    for (const dx of way) {
      const next = swipeSide(side, dx, canRight);
      if (next && next !== side) buzzes++;
      side = next;
    }
    return { buzzes, act: swipeAct(side, way.at(-1)!, vx, canRight) };
  };

  it("acts past its threshold, or on a flick that has gone half of it; a flick alone does nothing", () => {
    expect(go([-SWIPE - 1]).act).toBe("left");
    expect(go([SWIPE + 1]).act).toBe("right");
    expect(go([SWIPE + 1], 0, false)).toEqual({ buzzes: 0, act: null });
    expect(go([-20], -2).act).toBeNull();
    expect(go([20], 2).act).toBeNull();
    expect(go([-SWIPE / 2 - 1], -1.2).act).toBe("left");
    expect(go([SWIPE / 2 + 1], 1.2).act).toBe("right");
  });

  it("buzzes once for a finger that wavers at the threshold, and does what it buzzed for", () => {
    expect(go([-SWIPE - 2, -SWIPE + 6, -SWIPE - 2, -SWIPE + 6])).toEqual({ buzzes: 1, act: "left" });
  });

  it("takes it back when it comes well back, and buzzes again for the other side", () => {
    expect(go([-SWIPE - 2, -SWIPE / 2])).toEqual({ buzzes: 1, act: null });
    expect(go([-SWIPE - 2, SWIPE + 2])).toEqual({ buzzes: 2, act: "right" });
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

  it("keeps a card you've tapped on, or whose answer is held, in Waiting now however long it has waited", () => {
    const kept = new Set(["pc/five-hours:1"]);
    const { fresh, older } = triage(list, NOW, (d) => kept.has(d.id));
    expect(fresh.map((d) => d.agent.id)).toEqual(["prompt-old", "new", "five-hours", "edge"]);
    expect(older.map((d) => d.agent.id)).toEqual(["two-days"]);
  });

  it("moves a card to Older only at a new cut, keeps one you have your hand on, and never lifts one out of Older on a tap (round 3)", () => {
    // The tab was opened four hours ago: five-hours had waited one, two-days two days.
    const cut1 = NOW - 4 * 3600_000;
    const hand = new Set(["pc/five-hours:1", "mac/two-days:1"]);
    const handOn = (d: Decision) => hand.has(d.id);
    const stay = nextStay(list, cut1, new Set(), handOn);
    expect([...stay]).toEqual(["pc/five-hours:1"]);
    const now = triage(list, NOW, (d) => stay.has(d.id));
    // five-hours stays where it was; two-days, tapped in Older, stays in Older.
    expect(now.fresh.map((d) => d.agent.id)).toEqual(["prompt-old", "new", "five-hours", "edge"]);
    expect(now.older.map((d) => d.agent.id)).toEqual(["two-days"]);
    // Its answer went and your hand is off it: at the next cut it's Older.
    const later = nextStay(list, NOW, stay, () => false);
    expect(triage(list, NOW, (d) => later.has(d.id)).older.map((d) => d.agent.id)).toEqual(["five-hours", "two-days"]);
    // Still Not sent (answering): it stays, cut after cut.
    const still = nextStay(list, NOW, stay, handOn);
    expect([...nextStay(list, NOW + 60_000, still, handOn)]).toEqual(["pc/five-hours:1"]);
  });

  it("offers only the chosen machine's projects, so a filter never shows nothing while cards wait", () => {
    const nameOf = (d: Decision) => d.project?.name ?? null;
    // "tools" is only on pc: chosen on mac, it isn't offered and lets go.
    const mac = facetsFor(list, { project: "tools", hostId: "mac" }, nameOf);
    expect(mac.projects).toEqual([]);
    expect(mac.live).toEqual({ project: null, hostId: "mac" });
    expect(mac.shown.map((d) => d.agent.id)).toEqual(["prompt-old", "two-days"]);
    const pc = facetsFor(list, { project: "tools", hostId: "pc" }, nameOf);
    expect(pc.projects.map((p) => p.key)).toEqual(["garden", "tools"]);
    expect(pc.shown.map((d) => d.agent.id)).toEqual(["five-hours"]);
    expect(facetsFor(list, { project: null, hostId: null }, nameOf).shown).toHaveLength(5);
  });
});
