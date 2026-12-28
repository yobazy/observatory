// What's been put in a reply's form or ticked in its list goes once, with
// whichever answer goes: through the real outbox to a fake machine.
import { beforeEach, describe, expect, it, vi } from "vitest";

const kept = vi.hoisted(() => ({ text: null as string | null }));
vi.mock("@/nebula/decisions", () => ({ answered() {} }));
vi.mock("@/lib/haptics", () => ({ haptic: { tap() {}, press() {}, ok() {}, warn() {} } }));
vi.mock("react-native", () => ({ AppState: { addEventListener() {} } }));
vi.mock("expo-file-system/legacy", () => ({ cacheDirectory: "file:///cache/", getInfoAsync: async () => ({ exists: true }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { setItem: async (_: string, v: string) => void (kept.text = v), getItem: async () => kept.text },
}));

import { readCard } from "@shared/nebula/replycard";
import { pendingCard } from "@shared/nebula/openDecisions";
import { allHeld, askingIn, heldIn, holdIn, leaveOut } from "@shared/nebula/blockHeld";
import type { Decision } from "@shared/nebula/waiting";
import { sendAnswer } from "@/nebula/answer";
import { alongQuick, sendQuick, setTaps, tapsOf } from "@/nebula/cardPicks";
import { noteKey, sendCard, sendSoon, swipeSend } from "@/nebula/decisionSend";
import { draftOf, setDraft } from "@/nebula/drafts";
import { keepNow, startKeeping } from "@/nebula/keep";
import { laterOf, sendNow, undoLater } from "@/nebula/laterSend";
import { editBack, outboxOf, replyDeliver, retry } from "@/nebula/outbox";
import { mainOf } from "@/nebula/decisionView";
import { alongWith, blocksId, noteBeside } from "@/nebula/replyBlocks";
import { agent } from "./fixtures";
import { machines, said } from "./hostSim";

const F = "```";
const form = `${F}obs-form\nInvoice\nDue in: [30] days\n${F}`;
const list = `${F}obs-checklist\nBefore it ships\n[ ] Try it\n${F}`;
const ASKS = "**Needs you**\n1. Where? A) here (recommended) B) there";
const FORM = `**Ready**\n\n${ASKS}\n\n${form}`;
const LIST = `**Ready**\n\n${list}\n\n${ASKS}`;
const YESNO = `**Ready**\n\n${list}\n\n**Needs you**\nShall I push it?`;
const ANSWERS = "My answers to “Invoice”:\n- Due in: 14 days";
const TICKED = "I've done these from “Before it ships”:\n- Try it";

let count = 0;
let a = agent("agent-1", "w1");
let key = "";
const at = (text: string) => ({ n: 3, card: readCard(text) });
/** Fill in the form, or tick the list, of the reply `text`. */
function put(text: string) {
  const [{ raw, block }] = askingIn(readCard(text));
  holdIn(blocksId("pc", a, 3), raw, block.kind === "form" ? { "Due in": "14" } : { "Try it": "x" });
}
const texts = () => outboxOf("pc", a.id).map((i) => [i.text, i.state]);
const decision = (text: string) => ({ hostId: "pc", hostName: "pc", key, agent: a, project: null, id: `${key}:3`, w: { n: 3, card: readCard(text), earlier: [], prompt: false } }) as unknown as Decision;
const send = (text: string, all = false) => sendAnswer("pc", a, at(text), replyDeliver("pc", a), { all });

/** The thread on a machine that's up, its last reply `text`. */
async function up(text: string, ...more: string[]) {
  const m = machines("pc");
  await m.up("pc", [a]);
  m.transcript(a.id, [said(3, text, "claude"), ...more.map((t, i) => said(4 + i, t, "claude"))]);
  return m;
}

// Each test its own thread: what this phone sent a card is kept for the run.
beforeEach(() => {
  a = agent(`thread-${count++}`, "w1");
  key = `pc/${a.id}`;
});

describe("an answer from the reader", () => {
  it("has the picks, the note and the form in one message, typed once", async () => {
    const m = await up(FORM);
    put(FORM);
    setTaps(key, 3, { 1: "B" });
    setDraft(key, "go");
    expect(send(FORM)).toBe(true);
    expect(texts()).toEqual([[`1 B. go\n\n${ANSWERS}`, "sending"]]);
    expect(send(FORM)).toBe(false);
    await m.answer("pc");
    expect(m.typed("pc").filter(([, keys]) => keys.includes("Due in"))).toHaveLength(1);
  });

  it("that didn't go keeps the form with its picks: not in a second message, and back on Edit", async () => {
    const m = await up(FORM, "more");
    put(FORM);
    setTaps(key, 3, { 1: "A" });
    send(FORM, true);
    await m.answer("pc");
    expect(texts()).toEqual([[`1 A\n\n${ANSWERS}`, "failed"]]);
    expect(send(FORM)).toBe(false);
    expect(send(FORM, true)).toBe(false);
    expect(alongQuick("pc", a, at(FORM)).text).toBe("");
    retry(outboxOf("pc", a.id)[0].id);
    expect(send(FORM, true)).toBe(false);
    await m.answer("pc");
    expect(outboxOf("pc", a.id)).toHaveLength(1);
    editBack(outboxOf("pc", a.id)[0].id);
    expect(tapsOf(key)).toEqual({ n: 3, picks: { 1: "A" } });
    expect(alongWith(blocksId("pc", a, 3), readCard(FORM), "").text).toBe(ANSWERS);
  });

  it("doesn't go when the form was rewritten meanwhile", async () => {
    const m = await up(FORM.replace("[30] days", "[30] weeks"));
    put(FORM);
    send(FORM, true);
    await m.answer("pc");
    expect(texts()).toEqual([[ANSWERS, "failed"]]);
    expect(m.typed("pc")).toEqual([]);
  });

  it("from the form's own button leaves a command in the box, and sends the form", async () => {
    await up(FORM);
    setDraft(key, "/compact");
    expect(send(FORM, true)).toBe(true);
    expect(texts()).toEqual([[ANSWERS.replace("14", "30"), "sending"]]);
    expect(draftOf(key)).toBe("/compact");
  });

  it("goes without what × left out", async () => {
    await up(FORM);
    put(FORM);
    setTaps(key, 3, { 1: "A" });
    leaveOut(blocksId("pc", a, 3), ANSWERS);
    send(FORM);
    expect(texts()).toEqual([["1 A", "sending"]]);
  });
});

it("a one-tap answer takes what's ticked with it, and names it", async () => {
  await up(YESNO);
  put(YESNO);
  sendQuick("pc", a, at(YESNO), "Go ahead", replyDeliver("pc", a));
  expect(texts()).toEqual([[`Go ahead\n\n${TICKED}`, "sending"]]);
  expect(outboxOf("pc", a.id)[0].label).toBe("Go ahead · Before it ships");
});

it("a one-tap answer doesn't go to a thread that has said more, or asks something else now", async () => {
  let m = await up(YESNO, "**Needs you**\nShall I delete the old one?");
  sendQuick("pc", a, at(YESNO), "Go ahead", replyDeliver("pc", a));
  await m.answer("pc");
  expect(texts()).toEqual([["Go ahead", "failed"]]);
  expect(m.typed("pc")).toEqual([]);
  a = agent("agent-quick", "w1");
  key = `pc/${a.id}`;
  m = await up(YESNO.replace("push it", "delete it"));
  sendQuick("pc", a, at(YESNO), "Go ahead", replyDeliver("pc", a));
  await m.answer("pc");
  expect(texts()).toEqual([["Go ahead", "failed"]]);
  expect(m.typed("pc")).toEqual([]);
});

it("a one-tap answer goes to a question an earlier reply asked too, as Decisions shows it", async () => {
  const first = "**Built**\n\n**Needs you**\n1. **Merge #12?** The export drops the old CSV column, so scripts that read it would stop.\n\n**🟠 Keep open: waiting on you**";
  const again = "**Tests pass**\n\n**Needs you**\n1. **Merge #12?**\n\n**🟠 Keep open: waiting on you**";
  const m = machines("pc");
  await m.up("pc", [a]);
  const log = [said(1, first, "claude"), said(2, "run the tests first", "you"), said(3, again, "claude")];
  m.transcript(a.id, log);
  const { card } = pendingCard(log)!;
  // What it was asked with before is on it, which the reply alone doesn't say.
  expect(card.asks[0].before).toContain("CSV");
  sendQuick("pc", a, { n: 3, card }, "Go ahead", replyDeliver("pc", a));
  await m.answer("pc");
  expect(texts().filter(([, s]) => s === "failed")).toEqual([]);
  expect(JSON.stringify(m.typed("pc"))).toContain("Go ahead");
});

describe("a Decisions card", () => {
  it("with a form and a command in its note says what it sends: the picks and the form", async () => {
    await up(FORM);
    const d = decision(FORM);
    setTaps(key, 3, { 1: "A" });
    setDraft(noteKey(d), "/compact");
    const beside = noteBeside(draftOf(noteKey(d)), true);
    const { names } = alongWith(blocksId("pc", a, 3), readCard(FORM), beside, true);
    expect(mainOf(readCard(FORM), { 1: "A" }, !!beside.trim(), names)).toMatchObject({ label: "Send 1 A · Invoice" });
    sendCard(d, true);
    expect(texts()).toEqual([[`1 A\n\n${ANSWERS.replace("14", "30")}`, "sending"]]);
    expect(draftOf(noteKey(d))).toBe("/compact");
  });

  it("with a form isn't sent by a swipe; opened, it sends the form as it stands", async () => {
    await up(FORM);
    const d = decision(FORM);
    expect(swipeSend(d, { 1: "A" })).toBeNull();
    expect(swipeSend(d, {})).toBeNull();
    setTaps(key, 3, { 1: "A" });
    setDraft(noteKey(d), "thanks");
    expect(sendCard(d, true)).toBe(true);
    expect(texts()).toEqual([[`1 A. thanks\n\n${ANSWERS.replace("14", "30")}`, "sending"]]);
    expect(sendCard(d, true)).toBe(false);
  });

  it("names what's ticked on a swipe and while it's held, and sends it", async () => {
    await up(LIST);
    put(LIST);
    const d = decision(LIST);
    expect(swipeSend(d, { 1: "B" })?.label).toBe("Send 1 B · Before it ships");
    sendSoon(d, { 1: "B" }, "swipe", false);
    expect(laterOf(d.id)?.label).toBe("1 B · Before it ships");
    sendNow(d.id);
    expect(texts()).toEqual([[`1 B\n\n${TICKED}`, "sending"]]);
    undoLater(d.id);
  });
});

it("what you'd filled in is still there after the app restarts, for machines still paired", async () => {
  put(FORM);
  const [{ raw }] = askingIn(readCard(FORM));
  const id = blocksId("pc", a, 3);
  await keepNow();
  expect(kept.text).toContain("Due in");
  kept.text = kept.text!.replaceAll(id, `${id}0`);
  await startKeeping(["pc"]);
  expect(heldIn(`${id}0`, raw)).toEqual({ "Due in": "14" });
  kept.text = JSON.stringify({ blocks: { "gone/x:s:1 r": { A: "1" } } });
  await startKeeping(["pc"]);
  expect(Object.keys(allHeld()).some((k) => k.startsWith("gone/"))).toBe(false);
});
