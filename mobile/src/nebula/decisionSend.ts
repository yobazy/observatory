// How a Decisions card's answer goes (S83, Decisions round 1): its picks and
// note through S80's sendPicks and S84's outbox, taken at the moment it goes;
// "Send ★ its picks", a swipe right and a tap that completes a one-decision
// card hold it a moment first with Undo (laterSend.ts). Kept out of the
// card, since a card scrolled off screen still sends, and still leaves the
// list once its answer is in. Round 2: nothing goes for a card already
// answered from here (on its way, sent, or Not sent waiting on Retry or
// Edit), checked at the tap and again as a held answer goes; and the note
// is the one typed in the card, never the thread's reply box.
import type { Agent } from "@shared/nebula/types";
import { picksLine, type Picks } from "./replyCards";
import { sendPicks, sentOf, setTaps, tapsOf, clearTaps } from "./cardPicks";
import { draftOf, setDraft } from "./drafts";
import { outboxOf, replyDeliver, type Deliver } from "./outbox";
import { answered, type Decision } from "./decisions";
import { recommendedOf } from "./decisionView";
import { laterOf, sendLater, undoLater, UNDO_MS } from "./laterSend";
import { sent as sentToast } from "./toast";
import { track } from "@/metrics/track";
import { haptic } from "@/lib/haptics";

/** Cards on screen, by decision id: how each leaves (up and out). One off
 *  screen just goes from the list. */
const leaving = new Map<string, () => void>();

export function onLeave(id: string, leave: () => void) {
  leaving.set(id, leave);
  return () => {
    if (leaving.get(id) === leave) leaving.delete(id);
  };
}

const gone = (d: Decision) => (leaving.get(d.id) ?? (() => answered(d)))();

/** Where a Decisions card's note is typed: a box of its own, so the
 *  thread's reply box (whatever was half-typed in the reader) never goes
 *  with it. Edit after Not sent puts the note back here. */
export const noteKey = (d: Pick<Decision, "id">) => `${d.id}#note`;

/** This phone already answers reply `n` of the thread: it's on its way,
 *  sent, or Not sent (waiting on Retry or Edit). A second answer would be
 *  a second message. */
export function answering(hostId: string, agentId: string, n: number): boolean {
  return outboxOf(hostId, agentId).some((i) => i.card === n) || sentOf(`${hostId}/${agentId}`)?.n === n;
}

const answeringD = (d: Decision) => answering(d.hostId, d.agent.id, d.w.n);

/** Send the card's picks as tapped now, and the note typed in it: false
 *  when there's nothing to send, or it's already answered from here. */
export function sendCard(d: Decision): boolean {
  const card = d.w.card;
  if (!card || answeringD(d)) return false;
  const now = tapsOf(d.key);
  const picked = now?.n === d.w.n ? now.picks : {};
  const said = picksLine(picked);
  const box = noteKey(d);
  const text = draftOf(box);
  if (!said && !text.trim()) return false;
  haptic.press();
  setDraft(box, "");
  const deliver: Deliver = (words, opts) => replyDeliver(d.hostId, d.agent)(words, { ...opts, box });
  sendPicks(d.hostId, d.agent, { n: d.w.n, card }, picked, text, deliver, undefined, () => {
    haptic.ok();
    sentToast(said ? `Sent ${said}${text.trim() ? " + note" : ""}` : "Sent");
    gone(d);
  });
  return true;
}

/** A card's answer to hold with Undo: which decision, and how it goes. */
export interface HoldAt {
  /** decisionKey() with `hostId/agentId`: the Decisions card and the
   *  reader's card of the same reply share it. */
  id: string;
  hostId: string;
  agent: Pick<Agent, "id">;
  n: number;
}

/** Put `picks` on the card and `send()` after the undo time, unless undone
 *  (then the card has the picks it had before), or answered from here by
 *  then. False when nothing was held. */
export function holdPicks(at: HoldAt, picks: Picks, send: () => void, via: "button" | "swipe" | "chip" | "reader", recommended: boolean): boolean {
  if (answering(at.hostId, at.agent.id, at.n)) return false;
  const key = `${at.hostId}/${at.agent.id}`;
  const was = tapsOf(key);
  const before = was?.n === at.n ? was.picks : null;
  const restore = () => (before ? setTaps(key, at.n, before) : clearTaps(key));
  const go = () => {
    // Sent meanwhile some other way (the reader's Send, Retry): not twice.
    if (!answering(at.hostId, at.agent.id, at.n)) send();
  };
  if (!sendLater(at.id, picksLine(picks), go, UNDO_MS, Date.now(), restore)) return false;
  setTaps(key, at.n, picks);
  haptic.press();
  if (recommended) track("action", "decisions.take_recommended", { via, kind: "send", c: Object.keys(picks).length }, at.hostId);
  else if (via === "chip") track("action", "decisions.chip_send", { c: Object.keys(picks).length }, at.hostId);
  return true;
}

const holdOf = (d: Decision): HoldAt => ({ id: d.id, hostId: d.hostId, agent: d.agent, n: d.w.n });

/** Hold `picks` for a Decisions card, then send them with its note:
 *  "Send ★ its picks", a swipe right, or a tap completing a one-decision card. */
export function sendSoon(d: Decision, picks: Picks, via: "button" | "swipe" | "chip", recommended: boolean): boolean {
  return holdPicks(holdOf(d), picks, () => sendCard(d), via, recommended);
}

/** Undo: nothing goes, and the card has the picks it had before. */
export function undoSoon(d: Pick<Decision, "id" | "hostId">) {
  if (!undoLater(d.id)) return;
  haptic.tap();
  track("action", "decisions.undo", { kind: "send" }, d.hostId);
}

/** "Fill ★ 2 of 3": its picks on the card, to change or send. */
export function takePicks(d: Decision, current: Picks, picks: Picks) {
  setTaps(d.key, d.w.n, { ...current, ...picks });
  haptic.tap();
  track("action", "decisions.take_recommended", { via: "button", kind: "fill", c: Object.keys(picks).length }, d.hostId);
}

/** What a right swipe on this card does now, if anything: its main answer
 *  (your picks, else the reply's when they answer it all), held with Undo.
 *  Nothing once it's answered from here or already held. */
export function swipeSend(d: Decision, picks: Picks): { label: string; go(): void } | null {
  if (!d.w.card || d.w.prompt || answeringD(d) || laterOf(d.id)) return null;
  const line = picksLine(picks);
  if (line) return { label: `Send ${line}`, go: () => sendSoon(d, picks, "swipe", false) };
  const rec = recommendedOf(d.w.card);
  return rec.complete ? { label: `Send ★ ${picksLine(rec.picks)}`, go: () => sendSoon(d, rec.picks, "swipe", true) } : null;
}
