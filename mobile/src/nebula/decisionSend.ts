// How a Decisions card's answer goes (S83, Decisions round 1): its picks and
// note through S80's sendPicks and S84's outbox, taken at the moment it goes;
// "Send its picks" and a swipe right hold it a moment first with Undo
// (laterSend.ts). Kept out of the card, since a card scrolled off screen
// still sends, and still leaves the list once its answer is in.
import { picksLine, type Picks } from "./replyCards";
import { sendPicks, setTaps, tapsOf, clearTaps } from "./cardPicks";
import { draftOf, setDraft } from "./drafts";
import { replyDeliver } from "./outbox";
import { answered, type Decision } from "./decisions";
import { sendLater, undoLater } from "./laterSend";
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

/** Send the card's picks as tapped now, and its note: false when there's
 *  nothing to send. */
export function sendCard(d: Decision): boolean {
  const card = d.w.card;
  if (!card) return false;
  const now = tapsOf(d.key);
  const picked = now?.n === d.w.n ? now.picks : {};
  const said = picksLine(picked);
  const text = draftOf(d.key);
  if (!said && !text.trim()) return false;
  haptic.press();
  setDraft(d.key, "");
  sendPicks(d.hostId, d.agent, { n: d.w.n, card }, picked, text, replyDeliver(d.hostId, d.agent), undefined, () => {
    haptic.ok();
    sentToast(said ? `Sent ${said}${text.trim() ? " + note" : ""}` : "Sent");
    gone(d);
  });
  return true;
}

/** The picks before "Send its picks" put its own in, for Undo. */
const before = new Map<string, Picks | null>();

/** Put `picks` on the card and send them after the undo time: "Send its
 *  picks" (`via` button) or a swipe right. */
export function sendSoon(d: Decision, picks: Picks, via: "button" | "swipe", recommended: boolean) {
  const was = tapsOf(d.key);
  if (!sendLater(d.id, picksLine(picks), () => {
    before.delete(d.id);
    sendCard(d);
  })) return;
  before.set(d.id, was?.n === d.w.n ? was.picks : null);
  setTaps(d.key, d.w.n, picks);
  haptic.press();
  if (recommended) track("action", "decisions.take_recommended", { via, kind: "send", c: Object.keys(picks).length }, d.hostId);
}

/** Undo: nothing goes, and the card has the picks it had before. */
export function undoSoon(d: Decision) {
  if (!undoLater(d.id)) return;
  const was = before.get(d.id);
  before.delete(d.id);
  if (was) setTaps(d.key, d.w.n, was);
  else clearTaps(d.key);
  haptic.tap();
  track("action", "decisions.undo", { kind: "send" }, d.hostId);
}

/** "Take its picks": its picks on the card, to change or send. */
export function takePicks(d: Decision, current: Picks, picks: Picks) {
  setTaps(d.key, d.w.n, { ...current, ...picks });
  haptic.tap();
  track("action", "decisions.take_recommended", { via: "button", kind: "fill", c: Object.keys(picks).length }, d.hostId);
}
