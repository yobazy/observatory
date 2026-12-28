// How a Decisions card's answer goes (S83, Decisions round 1): its picks and
// note through S80's sendPicks and S84's outbox, taken at the moment it goes;
// "Send ★ its picks", a swipe right and a tap that completes a one-decision
// card hold it a moment first with Undo (laterSend.ts). Kept out of the
// card, since a card scrolled off screen still sends, and still leaves the
// list once its answer is in. Round 2: nothing goes for a card already
// answered from here (on its way, sent, or Not sent waiting on Retry or
// Edit), checked at the tap and again as a held answer goes; and the note
// is the one typed in the card, never the thread's reply box. Round 3: a
// tap on an option while an answer is held changes that answer (here and
// in the reader alike, `tapOption`), and Undo of a chip's answer puts back
// what was picked before the tap; a held answer says so to VoiceOver and
// waits longer while a screen reader is on; the held row says "+ note".
// A reply that asks nothing, with questions an earlier one left open, asks
// those (carriedAsks.ts, shared), and each answer names the reply it's to.
import type { Agent } from "@shared/nebula/types";
import { carriedAsks, carriedCard, withCarried } from "@shared/nebula/carriedAsks";
import { backLines, NO_ANSWER } from "@shared/nebula/inboxAnswers";
import type { Card } from "@shared/nebula/replycard";
import { typedAnswers } from "@shared/nebula/replycard";
import { picksLine, type Picks } from "./replyCards";
import { alongWith, blocksId, hasForm, noteBeside } from "./replyBlocks";
import { answering, noteCardSent, pick, sendPicks, sentOf, setTaps, tapsOf, clearTaps } from "./cardPicks";
import { draftOf, setDraft } from "./drafts";
import { replyDeliver, type Deliver } from "./outbox";
import { answered, type Decision } from "./decisions";
import { sendLeadCard } from "./leadCardSend";
import { recommendedOf } from "./decisionView";
import { heldWords, laterOf, sendLater, undoLater, UNDO_MS, UNDO_READER_MS } from "./laterSend";
import { announce, screenReaderOn, sent as sentToast } from "./toast";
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
 *  with it. Edit after Not sent puts the note back here. A lead's stays
 *  through a question answered or asked. */
export const noteKey = (d: Pick<Decision, "id" | "key" | "w">) => (d.w.lead ? `${d.key}:lead#note` : `${d.id}#note`);

export { answering };

const answeringD = (d: Decision) => answering(d.hostId, d.agent.id, d.w.n);

/** What an earlier reply left open, where that's what the card asks. */
const carriedOf = (d: Decision) => (d.w.card && !d.w.lead ? carriedAsks(d.w.card, d.w.earlier) : null);

/** The card as Decisions asks it: its own questions, else those left open
 *  earlier, numbered from 1. */
export function askedCard(d: Decision): { card: Card; carried: boolean } {
  const all = carriedOf(d);
  return all ? { card: carriedCard(d.w.card!, all), carried: true } : { card: d.w.card!, carried: false };
}

/** What's picked on the card, and what's left of `note`: under questions from
 *  earlier replies, "2 A" typed is a pick on the second one here, since sent as
 *  written the thread would guess whose 2 is meant. It wins over what was picked
 *  before it, by you or the reply's ★; an option tapped after it takes it out
 *  of the note (`untype`). So the latest goes, and the card shows it. */
export function pickedOn(d: Decision, tapped: Picks, note: string): { picks: Picks; rest: string } {
  const all = note.trim() ? carriedOf(d) : null;
  if (!all) return { picks: tapped, rest: note };
  const typed = typedAnswers(carriedCard(d.w.card!, all), note);
  return { picks: { ...tapped, ...typed.picks }, rest: typed.rest };
}

/** The pick typed for question `ask` made a tap, before an option of it is
 *  tapped: what's picked is then in one place, and Undo puts it back. */
function untype(d: Decision, ask: number) {
  const box = noteKey(d);
  const { picks, rest } = pickedOn(d, {}, draftOf(box));
  const { [ask]: letter, ...others } = picks;
  if (!letter) return;
  setDraft(box, [Object.entries(others).map(([n, l]) => `${n} ${l}`).join(", "), rest].filter((s) => s.trim()).join(", "));
  const t = tapsOf(d.key);
  setTaps(d.key, d.w.n, { ...(t?.n === d.w.n ? t.picks : {}), [ask]: letter });
}

/** Send the card's picks as tapped now, and the note typed in it, with what's
 *  been put in its forms and lists (`all`: every form as it stands): false
 *  when there's nothing to send, or it's already answered from here. */
export function sendCard(d: Decision, all = false): boolean {
  const card = d.w.card;
  if (!card || answeringD(d)) return false;
  const now = tapsOf(d.key);
  const tapped = now?.n === d.w.n ? now.picks : {};
  const box = noteKey(d);
  const typed = draftOf(box);
  if (d.w.lead) {
    if (!sendLeadCard(d, tapped, typed, box, () => gone(d), (what) => (haptic.ok(), sentToast(what ? `Sent ${what}` : "Sent as a message")))) return false;
    haptic.press();
    setDraft(box, "");
    return true;
  }
  const note = noteBeside(typed, all);
  const carried = carriedOf(d);
  const { picks: picked, rest: text } = pickedOn(d, tapped, note);
  const along = alongWith(blocksId(d.hostId, d.agent, d.w.n), card, text, all);
  const said = [picksLine(picked), ...along.names].filter(Boolean).join(" · ");
  if (!said && !text.trim()) return false;
  haptic.press();
  if (note === typed) setDraft(box, "");
  const at = { n: d.w.n, card };
  const onSent = () => {
    haptic.ok();
    sentToast(said ? `Sent ${said}${text.trim() ? " + note" : ""}` : "Sent");
    gone(d);
  };
  const deliver: Deliver = (words, opts) =>
    replyDeliver(d.hostId, d.agent)(words, {
      ...opts,
      box,
      // The picks aren't the latest reply's own, so they're put back here.
      ...(carried ? { onEdit: () => (opts?.onEdit?.(), setTaps(d.key, d.w.n, picked)) } : {}),
    });
  if (carried) {
    const back = backLines(d.w.earlier, { ...NO_ANSWER, back: withCarried({}, carried, picked) }).join("\n");
    sendPicks(d.hostId, d.agent, at, {}, text, deliver, undefined, onSent, { text: [back, along.text].filter(Boolean).join("\n\n"), names: said ? [said] : [] });
    // Shown on the card while it goes.
    noteCardSent(d.key, { ...sentOf(d.key)!, picks: picked });
  } else sendPicks(d.hostId, d.agent, at, picked, text, deliver, undefined, onSent, along);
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
 *  (then the card has the picks it had before: `before` when the caller
 *  read them before it changed the taps, else what's on the card now), or
 *  answered from here by then. False when nothing was held. */
export function holdPicks(
  at: HoldAt,
  picks: Picks,
  send: () => void,
  via: "button" | "swipe" | "chip" | "reader",
  recommended: boolean,
  opts: { before?: Picks | null; note?: boolean; names?: readonly string[] } = {},
): boolean {
  if (answering(at.hostId, at.agent.id, at.n)) return false;
  const key = `${at.hostId}/${at.agent.id}`;
  const was = tapsOf(key);
  const before = opts.before !== undefined ? opts.before : was?.n === at.n ? was.picks : null;
  const restore = () => (before && Object.keys(before).length ? setTaps(key, at.n, before) : clearTaps(key));
  const go = () => {
    // Sent meanwhile some other way (the reader's Send, Retry): not twice.
    if (!answering(at.hostId, at.agent.id, at.n)) send();
  };
  const label = `${[picksLine(picks), ...(opts.names ?? [])].join(" · ")}${opts.note ? " + note" : ""}`;
  // VoiceOver can't see the bar run out: it's told, and given longer.
  const ms = screenReaderOn() ? UNDO_READER_MS : UNDO_MS;
  if (!sendLater(at.id, label, go, ms, Date.now(), restore, { key, n: at.n, picks })) return false;
  setTaps(key, at.n, picks);
  haptic.press();
  announce(heldWords(label, ms));
  if (recommended) track("action", "decisions.take_recommended", { via, kind: "send", c: Object.keys(picks).length }, at.hostId);
  else if (via === "chip") track("action", "decisions.chip_send", { c: Object.keys(picks).length }, at.hostId);
  return true;
}

/** A tap on option `letter` of decision `ask`, on reply `n` of the thread
 *  `key`, whose answer may be held as `id`. Held, you're changing your
 *  mind: it doesn't go, and the tap changes the held picks (the others
 *  stay). The picks from before any of it, for Undo of a hold the tap
 *  starts. */
export function tapOption(id: string, key: string, n: number, ask: number, letter: string): Picks | null {
  const t = tapsOf(key);
  const heldPicks = laterOf(id) && t?.n === n ? t.picks : null;
  // Undo puts back what the card had before the hold…
  const undone = undoLater(id);
  const b = tapsOf(key);
  const before = b?.n === n ? b.picks : null;
  // …and the tap changes what was held.
  if (undone && heldPicks) setTaps(key, n, heldPicks);
  pick(key, n, ask, letter);
  return before;
}

const holdOf = (d: Decision): HoldAt => ({ id: d.id, hostId: d.hostId, agent: d.agent, n: d.w.n });

/** Hold `picks` for a Decisions card, then send them with its note:
 *  "Send ★ its picks", a swipe right, or a tap completing a one-decision card. */
export function sendSoon(d: Decision, picks: Picks, via: "button" | "swipe" | "chip", recommended: boolean, before?: Picks | null): boolean {
  return holdPicks(holdOf(d), picks, () => sendCard(d), via, recommended, { before, note: !!pickedOn(d, picks, draftOf(noteKey(d))).rest.trim(), names: namesOf(d) });
}

/** The forms and lists that go with its answer, by name. */
const namesOf = (d: Decision) => (d.w.card ? alongWith(blocksId(d.hostId, d.agent, d.w.n), d.w.card, draftOf(noteKey(d))).names : []);

/** A tap on a Decisions card's chip. On a folded one-decision card
 *  (`answers`) a pick is the answer, held with Undo; the same chip again
 *  takes it back, to what was picked before (A picked, B held, B again: A).
 *  True when it held one. */
export function chipPick(d: Decision, ask: number, letter: string, answers: boolean): boolean {
  const wasHeld = !!laterOf(d.id);
  untype(d, ask);
  const before = tapOption(d.id, d.key, d.w.n, ask, letter);
  const now = tapsOf(d.key);
  if (answers && wasHeld && (now?.n !== d.w.n || !now.picks[ask])) {
    setTaps(d.key, d.w.n, before ?? {});
    return false;
  }
  if (!answers || !d.w.card || now?.n !== d.w.n || now.picks[ask] !== letter) return false;
  return sendSoon(d, now.picks, "chip", recommendedOf(askedCard(d).card).picks[ask] === letter, before);
}

/** Undo: nothing goes, and the card has the picks it had before. */
export function undoSoon(d: Pick<Decision, "id" | "hostId">) {
  if (!undoLater(d.id)) return;
  haptic.tap();
  track("action", "decisions.undo", { kind: "send" }, d.hostId);
}

/** "Use its 2 ★ picks": its picks on the card, to change or send. */
export function takePicks(d: Decision, current: Picks, picks: Picks) {
  setTaps(d.key, d.w.n, { ...current, ...picks });
  haptic.tap();
  track("action", "decisions.take_recommended", { via: "button", kind: "fill", c: Object.keys(picks).length }, d.hostId);
}

/** What a right swipe on this card does now, if anything: its main answer
 *  (your picks, else the reply's when they answer it all), held with Undo.
 *  Nothing once it's answered from here or already held. */
export function swipeSend(d: Decision, tapped: Picks): { label: string; go(): void } | null {
  if (!d.w.card || d.w.prompt || answeringD(d) || laterOf(d.id)) return null;
  // A form is filled in and sent from the opened card, in full view.
  if (hasForm(d.w.card)) return null;
  const { picks, rest } = pickedOn(d, tapped, draftOf(noteKey(d)));
  const line = picksLine(picks);
  const plus = `${namesOf(d).map((n) => ` · ${n}`).join("")}${rest.trim() ? " + note" : ""}`;
  if (line) return { label: `Send ${line}${plus}`, go: () => sendSoon(d, picks, "swipe", false) };
  const rec = recommendedOf(askedCard(d).card);
  return rec.complete ? { label: `Send ★ ${picksLine(rec.picks)}${plus}`, go: () => sendSoon(d, rec.picks, "swipe", true) } : null;
}
