// Home's answers on their way (handoff.ts), with the app's way of reading,
// sending and looking. Each is kept until its thread shows it has it, over a
// restart too, and what you picked and wrote is let go only then.
import { enqueue } from "../queue";
import { askingNow, recheck, transcriptOf } from "../decisions";
import { describe } from "../preview";
import { recordRow } from "../resolvedStore";
import { claimSend, releaseSend } from "../sendClaims";
import { readScreen } from "../screen";
import { getState, subscribe } from "../store";
import { promptRows } from "../termDraft";
import type { Answer } from "../inboxAnswers";
import { answerOf, forgetAnswer, setAnswer } from "../../components/useAnswers";
import { counts } from "./counts";
import { forgetLook, getDesk, setDesk } from "./desk";
import { afterRestart, handOff, landed, lookAgain, promptHolds, timesSaid, type Handoff, type Ports } from "./handoff";
import { Kept, record } from "./kept";
import { contentOf } from "./queue";
import { shownOf, type Shown } from "./words";
import type { Waiting } from "../waiting";

/** A handoff with what its row under Sent says. */
export interface Outgoing extends Handoff {
  name: string;
  question: string;
  /** Your answer in words. */
  said: string;
  answer: Answer;
}

/** By thread: one at a time each. Gone from here once sent. */
export const outgoing = new Kept<Record<string, Outgoing>>("observatory.home.out", (raw) =>
  Object.fromEntries(Object.entries(record<Outgoing>((h) => typeof h.text === "string" && !!h.shown)(raw)).map(([id, h]) => [id, afterRestart(h) as Outgoing])),
);

/** Questions answered from here, as thread:reply, so one isn't shown again
 *  in the moment before its thread moves. */
const answered = new Set<string>();
const replyKey = (agent: string, n: number) => `${agent}:${n}`;
export const isAnswered = (w: Waiting) => !w.prompt && answered.has(replyKey(w.agent.id, w.n));

/** The question as it stands, to compare and to send against. */
export const shownNow = (w: Pick<Waiting, "agent" | "prompt" | "n" | "card">, pics: Record<string, number> = {}): Shown => shownOf(contentOf({ ...w, earlier: [] }), w.n, w.card, pics);

/** Why a thread can't take an answer now. */
export function cantTake(id: string): string | null {
  const s = getState();
  const a = s.agents[id];
  if (!a || a.archived) return "The thread is closed";
  if (s.link.state !== "connected") return "Observatory isn't connected to nebula";
  const machine = s.machineOf[id];
  if (machine && s.hubs[machine]?.state !== "connected") return `${machine} can't be reached`;
  if (a.status === "running") return "The thread is working again";
  if (a.status === "needs_feedback") return "The thread stopped on a prompt in its terminal. Answer that first";
  if (a.status === "disconnected") return "The thread is disconnected";
  return null;
}

const ports: Ports = {
  async asks(id) {
    const agent = getState().agents[id];
    const now = agent ? await askingNow(agent) : undefined;
    if (now === undefined) return { state: "unreadable" };
    if (!now) return { state: "nothing" };
    const pics = outgoing.get()[id]?.shown.pics ?? {};
    // A picture that's gone since says nothing new; one redrawn does.
    const at = await Promise.all(Object.keys(pics).map((p) => describe(p, id).then((f) => [p, f.modified] as const, () => [p, 0] as const)));
    return { state: "asks", shown: shownNow({ agent: agent!, prompt: false, n: now.n, card: now.card }, Object.fromEntries(at)) };
  },
  cant: cantTake,
  async send(id, text) {
    return enqueue(getState().agents[id], text, { stay: true });
  },
  async look(id, text) {
    const agent = getState().agents[id];
    if (!agent) return { logged: null, atPrompt: false, status: null, queued: false };
    const log = await transcriptOf(agent);
    const logged = log && timesSaid(log.entries, text);
    // Only when its log hasn't got it is its screen worth reading.
    const rows = logged ? null : await readScreen(agent).catch(() => null);
    const now = getState();
    const a = now.agents[id];
    return {
      logged,
      atPrompt: !!rows && promptHolds(promptRows(rows), text),
      status: a ? { status: a.status, at: a.status_changed_at } : null,
      queued: !!now.queue[id]?.some((q) => q.text === text),
    };
  },
  claim: claimSend,
  release: releaseSend,
  now: Date.now,
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  put,
};

function put(h: Handoff) {
  const was = outgoing.get()[h.agent];
  if (!was || was.id !== h.id) return;
  const now: Outgoing = { ...was, ...h };
  if (landed(h.phase) && !landed(was.phase)) arrived(now);
  if (h.phase === "failed" && was.phase !== "failed") {
    counts.note("home.send", { ok: false, step: was.phase === "checking" ? "check" : "deliver" });
    // It waited in the queue and was taken out: your answer comes back.
    if (was.phase === "queued") {
      answered.delete(replyKey(h.agent, h.shown.n));
      if (!answerOf(h.agent).draft.trim()) setAnswer(h.agent, () => was.answer);
      recheck([h.agent]);
    }
  }
  if (h.phase === "unknown" && was.phase !== "unknown") counts.note("home.send", { ok: false, step: "confirm" });
  if (h.phase === "changed" || h.phase === "elsewhere") recheck([h.agent]);
  outgoing.set((s) => {
    const { [h.agent]: _, ...rest } = s;
    return h.phase === "sent" ? rest : { ...rest, [h.agent]: now };
  });
}

function arrived(h: Outgoing) {
  answered.add(replyKey(h.agent, h.shown.n));
  recordRow({ id: h.agent, name: h.name, question: h.question, said: h.said, at: Date.now() });
  // Not words written since for something else.
  if (JSON.stringify(answerOf(h.agent)) === JSON.stringify(h.answer)) forgetAnswer(h.agent);
  forgetLook(h.agent);
  counts.sent(h.key);
  counts.note("home.send");
  const { run } = getDesk();
  setDesk({ run: { ...run, sent: run.sent + 1 } });
}

/** Send an answer; the card shows how it goes. */
export async function sendAnswer(o: Omit<Outgoing, "id" | "phase" | "at">) {
  const was = outgoing.get()[o.agent];
  // One that may have arrived is looked for first, never sent over.
  if (was && ["checking", "sending", "confirming", "unknown", "queued"].includes(was.phase)) return;
  const h: Outgoing = { ...o, id: `${o.agent}-${Date.now()}`, phase: "checking", at: Date.now() };
  outgoing.set((s) => ({ ...s, [o.agent]: h }));
  const got = await handOff(h, ports);
  // Another page had this thread's answer on its way: nothing of ours went.
  if (got.phase === "checking") put({ ...h, phase: "failed", why: "Another answer to this thread is on its way" });
}

/** Look for one that's unconfirmed. Nothing is sent. */
export async function checkAgain(agent: string) {
  const h = outgoing.get()[agent];
  if (h && (h.phase === "unknown" || h.phase === "queued")) await lookAgain(h, ports);
}

/** Its card is done with (the question changed, or it was put off). */
export const dropOutgoing = (agent: string) =>
  outgoing.set((s) => (s[agent] && !["checking", "sending", "confirming", "unknown", "queued"].includes(s[agent].phase) ? Object.fromEntries(Object.entries(s).filter(([id]) => id !== agent)) : s));

let watching = false;
/** From the first time Home is up: one that waited in the queue is followed
 *  until its thread has it, and an unconfirmed one looked for when its
 *  thread moves. */
export function watchOutgoing() {
  if (watching) return;
  watching = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const moved = new Map<string, number>();
  const run = () => {
    timer = null;
    const s = getState();
    for (const h of Object.values(outgoing.get())) {
      const at = s.agents[h.agent]?.status_changed_at ?? 0;
      if (h.phase === "queued" && s.queue[h.agent]?.some((q) => q.text === h.text)) continue;
      if (h.phase !== "queued" && (h.phase !== "unknown" || moved.get(h.id) === at)) continue;
      moved.set(h.id, at);
      void checkAgain(h.agent);
    }
  };
  // A moment for its log to have it.
  const soon = () => {
    if (!timer && Object.values(outgoing.get()).some((h) => h.phase === "queued" || h.phase === "unknown")) timer = setTimeout(run, 4_000);
  };
  subscribe(soon);
  outgoing.subscribe(soon);
  soon();
}
