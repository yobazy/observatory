// Answering a lead's card in Decisions: each answer goes to its question on
// the lead's desk, as a line that names it (leadWaiting.ts), through the
// lead's own outbox, so one at work gets it when its turn ends. Just before
// it goes the desk is read again: a question answered or reworded since
// isn't answered, and the card says Not sent. Words that answer nothing go
// as your own message, and the questions stay.
import { goneFrom, leadFrom, leadPlan, planText } from "@shared/nebula/leadWaiting";
import { LEAD_LAST } from "@shared/nebula/waiting";
import { noteCardSent, setTaps, unsend } from "./cardPicks";
import { conn } from "./conns";
import { answered, leadAnswers, leadUnanswered, type Decision } from "./decisions";
import { leadDeliver } from "./leadOutbox";
import type { OutItem } from "./outbox";
import type { HostClient } from "./hostClient";
import { picksLine, type Picks } from "./replyCards";
import { getApp, liveOf } from "./store";
import { track } from "@/metrics/track";

/** Send `picks` and `note` on the lead's card `d`. `box`: where Edit puts the
 *  note back. `leave`: how the card goes, once its answer is taken; `said`:
 *  told what went. Null with nothing to send. */
export function sendLeadCard(d: Decision, picks: Picks, note: string, box: string, leave: () => void, said: (what: string) => void): OutItem | null {
  const plan = leadPlan(d.w, picks, note);
  if (!plan.answers.length && !plan.words) return null;
  const deliver = leadDeliver(d.hostId, d.agent);
  // The phone's own words: nothing on the card is answered by them.
  if (!plan.answers.length) return deliver(plan.words, { box, draft: note.trim(), onSent: () => said("") });
  const n = d.w.n;
  const text = planText(plan);
  let moved = false;
  const check = async () => {
    let t: Awaited<ReturnType<HostClient["readTranscript"]>>;
    try {
      t = await conn(d.hostId).readTranscript(d.agent, null, { last: LEAD_LAST, talk: true });
    } catch (e) {
      // Lost with the connection: the outbox checks again once it's back.
      if (liveOf(getApp(), d.hostId).socket !== "up") throw e;
      return;
    }
    if (!t) return;
    // Its desk, whatever its terminal shows: a prompt holds the send by itself.
    const now = leadFrom({ ...d.agent, status: "finished" }, t.entries);
    if (!goneFrom(now, d.w, plan.answers).length) return;
    moved = true;
    track("action", "card.send", { ok: false, step: "changed" }, d.hostId);
    throw new Error(`${d.agent.name}'s question was answered or changed since. Look again.`);
  };
  leadAnswers(d, plan.answers.map((a) => a.q));
  noteCardSent(d.key, { n, picks, text });
  const label = picksLine(Object.fromEntries(plan.answers.map((a) => [a.n, a.pick])));
  const item = deliver(text, {
    card: n,
    label,
    draft: note.trim(),
    box,
    check,
    onSent: () => {
      track("action", "card.send", { ok: true, c: plan.answers.length, kind: note.trim() ? "note" : undefined }, d.hostId);
      // Held till its turn ended, the card went when it was taken.
      if (item.state === "held") answered(d);
      else leave();
      said(label);
    },
    onFail: () => {
      unsend(d.key, n);
      leadUnanswered(d);
    },
    onEdit: () => {
      unsend(d.key, n);
      leadUnanswered(d);
      if (!moved) setTaps(d.key, n, picks);
    },
  });
  if (item.state === "held") leave();
  return item;
}
