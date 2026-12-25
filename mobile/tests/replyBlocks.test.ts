import { beforeEach, describe, expect, it } from "vitest";
import { readCard } from "@shared/nebula/replycard";
import { allHeld, askingIn, holdIn, leaveOut, restoreHeld } from "@shared/nebula/blockHeld";
import { alongWith, blocksId, hasForm, sameBlocks, takesInput } from "@/nebula/replyBlocks";
import { answerableInline, cardWhy, quickReplies } from "@/nebula/replyCards";
import { mainOf, recommendedOf } from "@/nebula/decisionView";

const F = "```";
const form = `${F}obs-form\nInvoice defaults\nDue in: [30] days\nCurrency: (USD) | EUR\n${F}`;
const list = `${F}obs-checklist\nBefore it ships\n[x] Tests\n[ ] Try it\n[ ] Sign in\n${F}`;
const card = readCard(`**Ready.**\n\n${list}\n\n**Needs you**\n1. Where?  A SQLite (recommended) · B Postgres\n\n${form}`);
const rawOf = (kind: string) => askingIn(card).find((a) => a.block.kind === kind)!.raw;
const FORM = "My answers to “Invoice defaults”:\n- Due in: 14 days\n- Currency: USD";

let id = "";
let n = 0;
beforeEach(() => void (id = blocksId("mac", { id: "a", session_id: "s" }, n++)));

describe("what goes along with an answer", () => {
  it("is nothing until you've put something in", () => {
    expect(alongWith(id, card, "")).toEqual({ text: "", names: [] });
  });

  it("is the form you touched and what you ticked, by name", () => {
    holdIn(id, rawOf("form"), { "Due in": "14" });
    holdIn(id, rawOf("checklist"), { "Try it": "x" });
    expect(alongWith(id, card, "go")).toEqual({ text: `I've done these from “Before it ships”:\n- Try it\n\n${FORM}`, names: ["Before it ships", "Invoice defaults"] });
  });

  it("is every form as it stands from the form's own button", () => {
    expect(alongWith(id, card, "", true)).toEqual({ text: FORM.replace("14", "30"), names: ["Invoice defaults"] });
  });

  it("is nothing with a command, or once taken out, until it changes", () => {
    holdIn(id, rawOf("form"), { "Due in": "14" });
    expect(alongWith(id, card, "/compact").text).toBe("");
    leaveOut(id, FORM);
    expect(alongWith(id, card, "ok").text).toBe("");
    holdIn(id, rawOf("form"), { "Due in": "7" });
    expect(alongWith(id, card, "ok").text).toContain("Due in: 7 days");
  });

  it("comes back after a restart, under what's been put in since", () => {
    restoreHeld({ [`${id}:x`]: { A: "old" } });
    expect(allHeld()[`${id}:x`]).toEqual({ A: "old" });
    restoreHeld({ [`${id}:x`]: { A: "older" } });
    expect(allHeld()[`${id}:x`]).toEqual({ A: "old" });
  });
});

describe("a card with a form", () => {
  it("is never answered by one tap that leaves the form out", () => {
    expect(hasForm(card)).toBe(true);
    expect(recommendedOf(card)).toEqual({ picks: { 1: "A" }, complete: false });
    expect(answerableInline(card)).toBe(false);
    expect(quickReplies(readCard(`**Needs you**\nShall I push it?\n\n${form}`))).toEqual([]);
  });

  it("says on its button what goes", () => {
    expect(mainOf(card, { 1: "B" }, true, ["Invoice defaults"])).toMatchObject({ kind: "send", label: "Send 1 B · Invoice defaults + note", a11y: "Send 1 B, Invoice defaults with your note" });
    expect(mainOf(card, {}, false, ["Invoice defaults"])).toMatchObject({ kind: "send", label: "Send Invoice defaults" });
  });

  it("is told by the form's name where there's room for a line", () => {
    expect(cardWhy(readCard(`**Needs you**\n${form}`))).toBe("Fill in Invoice defaults");
  });

  it("isn't the same once its form was rewritten", () => {
    const now = readCard(`**Needs you**\n${form.replace("EUR", "GBP")}`);
    expect(sameBlocks(readCard(`**Needs you**\n${form}`), now)).toBe(false);
  });
});

it("a plain reply with something left to tick takes an answer; one all done doesn't", () => {
  expect(takesInput(readCard(`Here's where it stands.\n\n${list}`))).toBe(true);
  expect(takesInput(readCard(`Here.\n\n${F}obs-checklist\n[x] Tests\n${F}`))).toBe(false);
});
