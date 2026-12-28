// Decisions' answers on their way (answerOut.ts), with the app's own ways of
// sending and looking. Each is kept until its thread's log shows it, over a
// restart too, and what you picked and wrote is let go only then. One that
// doesn't show up comes back to its card, saying so.
import { pressedSend } from "./appSaid";
import { answerIn, forgetAnswer } from "../components/useAnswers";
import { afterRestart, confirm, fromQueue, handOver, lookAgain, NO_TRACE, traceOf, underWay, type Handoff, type Ports, type Typed } from "./answerOut";
import { transcriptOf } from "./decisions";
import { notArrived, type Missing, type Said } from "./notArrived";
import { addToDraft } from "./drafts";
import type { Answer } from "./inboxAnswers";
import { Kept, record } from "./kept";
import { sayToLead, settleAnswers } from "./leadDeskActions";
import { sendLeadCard } from "./leadCardSend";
import { leadPlan, planLine, type LeadAnswer } from "./leadWaiting";
import { OWN_THREAD } from "./ownThread";
import { setPaneMode } from "./pane";
import { enqueue } from "./queue";
import { answeringOf, type Answering } from "./resolvedDecisions";
import { recordResolved } from "./resolvedStore";
import { readScreen } from "./screen";
import { releaseSend } from "./sendClaims";
import { flash, getState, setState, subscribe, useAppState } from "./store";
import { inputBox } from "./termDraft";
import { decisionKey, type Waiting } from "./waiting";

/** A card's answer on its way. */
export interface Outgoing extends Handoff {
  /** Its card (InboxRail's keyOf). */
  key: string;
  name: string;
  /** What went, for Resolved. */
  answer: Answer;
  /** What you'd picked and written as it was kept then, let go of once it's there. */
  kept?: Answer;
  /** For Resolved: what it asked. */
  as: Answering;
  /** A lead's questions it answers. */
  lead?: LeadAnswer[];
  /** Words to a lead that answer nothing: its card stays up meanwhile. */
  stays?: true;
}

/** By thread: one at a time each. Gone from here once its thread has it. */
const outs = new Kept<Record<string, Outgoing>>("observatory.decisions.out", (raw) =>
  Object.fromEntries(Object.entries(record<Outgoing>((h) => typeof h.text === "string" && typeof h.key === "string" && !!h.answer && !!h.as)(raw)).map(([id, h]) => [id, afterRestart(h)])),
);
/** By thread, what was typed there and never seen to arrive. */
const typed = new Kept<Record<string, Typed>>("observatory.decisions.typed", record<Typed>((t) => typeof t.text === "string" && !!t.before));
const setTyped = (agent: string, t: Typed | null) =>
  typed.set(({ [agent]: _, ...rest }) => (t ? { ...rest, [agent]: t } : rest));

/** Cards whose thread has their answer, until it moves on and they leave by themselves. */
const arrived = new Set<string>();
/** Lately arrived, newest first, for the line over the card. */
let lately: { id: string; at: number }[] = [];

export const useOuts = outs.use;
export const outOf = (agent: string): Outgoing | undefined => outs.get()[agent];
export const latelySent = () => lately;
export const clearLately = () => void (lately = []);
/** A thread has your answer. */
export const noteArrived = (id: string) => void (lately = [{ id, at: Date.now() }, ...lately.filter((m) => m.id !== id)].slice(0, 12));

const waits = (h: Handoff) => underWay(h.phase) || h.phase === "queued";
/** Whether card `key` is off the list: its answer is on its way, or there. */
export const isAway = (agent: string, key: string): boolean => {
  const h = outOf(agent);
  return arrived.has(key) || (!!h && h.key === key && !h.stays && waits(h));
};

const io = {
  async look(id: string, text: string) {
    const agent = getState().agents[id];
    if (!agent) return NO_TRACE;
    const log = await transcriptOf(agent);
    // Asleep, it has no prompt to hold anything.
    const rows = agent.alive ? await readScreen(agent).catch(() => null) : [];
    return traceOf(text, log && { session: agent.session_id ?? null, entries: log.entries }, rows && (agent.alive ? inputBox(rows) : []));
  },
  inQueue: (id: string, item: string) => getState().queue[id]?.find((q) => q.id === item)?.text ?? null,
  now: Date.now,
  wait: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
};

/** Runs `send` and says where the text went: an item in the thread's queue, or straight in. */
const sender = (agent: string, text: string, send: () => Promise<unknown>) => async () => {
  const had = new Set((getState().queue[agent] ?? []).map((q) => `${q.id}\n${q.text}`));
  await send();
  const squash = (s: string) => s.replace(/\s+/g, "");
  const item = (getState().queue[agent] ?? []).find((q) => !had.has(`${q.id}\n${q.text}`) && squash(q.text).includes(squash(text)));
  return item ? { queued: item.id } : null;
};

function put(h: Handoff) {
  const was = outs.get()[h.agent];
  if (!was || was.id !== h.id) return;
  const now: Outgoing = { ...was, ...h };
  if (h.phase === "confirming" || (h.phase === "sending" && h.before)) setTyped(h.agent, { text: h.text, on: h.on, before: h.before! });
  if (h.phase === "sent" || h.phase === "queued") setTyped(h.agent, null);
  if (h.phase === "sent") return there(now);
  outs.set((s) => ({ ...s, [h.agent]: now }));
  if ((h.phase === "failed" || h.phase === "unknown") && was.phase !== h.phase) notThere(now);
}

/** Its thread has it. */
function there(h: Outgoing) {
  if (!h.stays) arrived.add(h.key);
  noteArrived(h.agent);
  if (h.lead) settleAnswers({ id: h.agent, name: h.name }, h.lead);
  else if (!h.stays) recordResolved(h.as, h.answer);
  // Not words written since for something else.
  if (h.kept) forgetAnswer(h.agent, h.kept);
  outs.set(({ [h.agent]: _, ...rest }) => rest);
  if (h.stays) flash(`${h.name} has your message. ${h.as.card?.asks.length === 1 ? "Its question is" : "Its questions are"} still open`);
}

/** It isn't: said wherever else you are, with a way back to the card. */
function notThere(h: Outgoing) {
  // Decisions says it itself, on the card and in the foot of the page.
  if (getState().view === "inbox") return;
  flash(`${h.name} doesn't have your answer. ${h.why ?? "It didn't go"}`, 10_000, { label: "Show", run: () => showCard(h.agent) });
}

/** Send an answer. Resolves once it's settled one way or the other; the
 *  thread's claim (sendClaims.ts) is let go then. Never throws. */
export async function sendAnswer(o: Omit<Outgoing, "id" | "phase" | "at">, send: () => Promise<unknown>): Promise<Handoff> {
  const h: Outgoing = { ...o, id: `${o.agent}-${Date.now()}`, on: o.key, phase: "sending", at: Date.now() };
  arrived.delete(o.key);
  outs.set((s) => ({ ...s, [o.agent]: h }));
  try {
    return await handOver(h, { ...io, put, send: sender(o.agent, o.text, send) }, typed.get()[o.agent]);
  } finally {
    releaseSend(o.agent);
  }
}

/** Send what's on card `w`: a lead's answers go to their questions, any
 *  other's to its thread. `late`: its thread has gone on, so each answer goes
 *  with its question, in these words. */
export function sendCard(w: Waiting, answer: Answer, text: string, late = ""): Promise<Handoff> {
  const { agent } = w;
  const o = { agent: agent.id, key: decisionKey(agent.id, w), name: agent.name, answer, kept: answerIn(agent.id), as: answeringOf(w) };
  if (!w.lead) pressedSend(agent.id, late || text);
  if (!w.lead || late) return sendAnswer({ ...o, text: late || text }, () => (w.lead ? sayToLead(agent, late) : enqueue(agent, late || text, { stay: true })));
  const plan = leadPlan(w, answer.picks, answer.draft);
  const to = plan.answers.length ? { text: plan.answers.map(planLine).join("\n"), lead: plan.answers } : { text: plan.words, stays: true as const };
  return sendAnswer({ ...o, ...to }, () => sendLeadCard(w, answer, false));
}

/** Words typed at a prompt in a thread's terminal: resolves once the thread
 *  has them, and throws, saying why, when it doesn't show them. `on`: this
 *  message, the same again only when it's tried again. */
export async function sendWords(agent: string, text: string, on: string, send: () => Promise<unknown>): Promise<void> {
  const at = getState().agents[agent];
  // A CLI with no log to look in: typed is all there is to say.
  if (!at || !(await transcriptOf(at))) return void (await send());
  const h: Handoff = { id: `${agent}-w`, agent, text, on, phase: "sending", at: Date.now() };
  const put = (x: Handoff) => {
    if (!x.before || (x.phase !== "sending" && x.phase !== "confirming")) return;
    setTyped(agent, { text, on, before: x.before });
    lost.set((s) => (s[on] ? { ...s, [on]: { ...s[on], before: x.before } } : s));
  };
  const ports: Ports = { ...io, put, send: sender(agent, text, send) };
  const got = await handOver(h, ports, typed.get()[agent]);
  if (got.phase === "sent" || got.phase === "queued") return setTyped(agent, null);
  const name = getState().agents[agent]?.name ?? "The thread";
  throw new Error(`${name} doesn't have your reply. ${got.why ?? "It didn't go"}`);
}

const lost = new Kept<Record<string, Said>>("observatory.decisions.lost", record<Said>((w) => typeof w.text === "string" && typeof w.agent === "string"));
/** Being sent right now, by id. After a restart nothing is, so what's kept didn't get there. */
const going = new Set<string>();
const dropLost = (id: string) => lost.set(({ [id]: _, ...rest }) => rest);

/** Words that turn a prompt down. `deny` presses its No, and `closed` throws
 *  when it's still up a while later: its card may have gone by then. They're kept from before that until the thread has them, so closing the app
 *  in between loses nothing. Throws, saying why, when they don't get there. */
export async function denyInWords(agent: string, text: string, deny: () => Promise<void>, closed: () => Promise<void>, send: () => Promise<unknown>): Promise<void> {
  const id: string = crypto.randomUUID();
  going.add(id);
  lost.set((s) => ({ ...s, [id]: { agent, text, at: Date.now() } }));
  try {
    try {
      await deny();
    } catch (e) {
      // Nothing was pressed, and they're still in its box.
      dropLost(id);
      throw e;
    }
    // The same words again, where they were never typed, were another try at them.
    lost.set((s) => Object.fromEntries(Object.entries(s).filter(([k, w]) => k === id || w.agent !== agent || w.text !== text || w.before)));
    await closed();
    await sendWords(agent, text, id, send);
    dropLost(id);
  } finally {
    going.delete(id);
    // Told, though nothing in it changed: it isn't on its way now.
    lost.set((s) => ({ ...s }));
  }
}

/** What didn't arrive, as Decisions says it. */
export const useNotArrived = (focus: string | null): Missing[] => notArrived({ words: lost.use(), going, outs: outs.use(), agents: useAppState().agents, focus });

/** Into its thread's reply box, to look at and send from there. */
export function takeBack(m: Missing) {
  const h = outs.get()[m.agent];
  // All of its words at once, as you wrote them.
  const words = Object.entries(lost.get()).filter(([id, w]) => m.what === "words" && w.agent === m.agent && !going.has(id)).sort(([, a], [, b]) => a.at - b.at);
  const text = m.what === "words" ? words.map(([, w]) => w.text).join("\n") : h?.id === m.id ? h.text : undefined;
  if (!text) return;
  // The box is in the Read view.
  setPaneMode("read");
  addToDraft(m.agent, text);
  if (m.what === "answer" && h?.kept) forgetAnswer(m.agent, h.kept);
  words.forEach(([id]) => dropLost(id));
  if (m.what === "answer") letGo(m);
}
/** Nothing more to say about it. A card that's still up has your picks. */
export function letGo(m: Missing) {
  if (m.what === "words") dropLost(m.id);
  else if (outs.get()[m.agent]?.id === m.id) outs.set(({ [m.agent]: _, ...rest }) => rest);
}
/** They can still show up: then there's nothing to say. */
async function lookForWords(id: string, w: Said) {
  if (!w.before || going.has(id)) return;
  const got = await lookAgain({ id, agent: w.agent, text: w.text, phase: "unknown", at: w.at, before: w.before }, { ...io, put: () => {} });
  if (got.phase === "sent") dropLost(id);
}

// ---- going to a card ----

let wanted: string | null = null;
const wants = new Set<() => void>();
/** Open Decisions on `agent`'s card. */
export function showCard(agent: string) {
  wanted = agent;
  setState({ view: "inbox" });
  wants.forEach((f) => f());
}
export const onWanted = (f: () => void) => (wants.add(f), () => void wants.delete(f));
export const takeWanted = () => {
  const w = wanted;
  wanted = null;
  return w;
};

// ---- after it was sent ----

const busy = new Set<string>();
/** Queued ones as they go, and ones that hadn't shown up when they do. */
async function follow(h: Outgoing) {
  if (busy.has(h.id)) return;
  busy.add(h.id);
  try {
    const q = fromQueue(h, io);
    if (q === "left") await confirm(h, { ...io, put });
    else if (q) put(q);
    else if (h.phase === "unknown" && h.before) await lookAgain(h, { ...io, put });
  } finally {
    busy.delete(h.id);
  }
}
/** Looked for again this often while the app is open. */
const AGAIN_MS = 5_000;
if (!OWN_THREAD) {
  const all = (which: (h: Outgoing) => boolean) => Object.values(outs.get()).forEach((h) => which(h) && void follow(h));
  let queue: unknown = null;
  subscribe(() => {
    const s = getState();
    if (!s.loaded || s.queue === queue) return;
    queue = s.queue;
    all((h) => !!h.queued && h.phase !== "confirming");
  });
  setInterval(() => {
    if (!getState().loaded) return;
    all((h) => h.phase === "unknown");
    Object.entries(lost.get()).forEach(([id, w]) => void lookForWords(id, w));
  }, AGAIN_MS);
}
