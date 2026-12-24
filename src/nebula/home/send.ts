// Home's answers on their way (handoff.ts), with the app's way of reading,
// sending and looking. Each is kept until its thread shows it has it, over a
// restart too, and what you picked and wrote is let go only then.
import { enqueue } from "../queue";
import { askingNow, recheck, transcriptOf } from "../decisions";
import { describe } from "../preview";
import { recordRow } from "../resolvedStore";
import { claimSend, releaseSend } from "../sendClaims";
import { readScreen } from "../screen";
import { flash, getState, setState, subscribe } from "../store";
import { inputBox } from "../termDraft";
import type { Answer } from "../inboxAnswers";
import { answerOf, forgetAnswer, setAnswer } from "../../components/useAnswers";
import { counts } from "./counts";
import { chooseMode, forgetLook, getDesk, looked, setDesk } from "./desk";
import { afterRestart, handOff, lookAgain, NO_TRACE, stillThere, traceOf, underWay, type Handoff, type Ports, type Typed } from "./handoff";
import { Kept, record } from "./kept";
import { contentOf } from "./queue";
import { shownOf, type Shown } from "./words";
import type { Waiting } from "../waiting";
import { inWindow } from "../windowsOpen";

/** A handoff with what its row under Sent says. */
export interface Outgoing extends Handoff {
  name: string;
  question: string;
  /** Your answer in words. */
  said: string;
  answer: Answer;
  /** What of it wasn't in the message, to keep once that arrives. */
  left?: Answer;
}

/** By thread: one at a time each. Gone from here once sent. */
export const outgoing = new Kept<Record<string, Outgoing>>("observatory.home.out", (raw) =>
  Object.fromEntries(Object.entries(record<Outgoing>((h) => typeof h.text === "string" && !!h.shown)(raw)).map(([id, h]) => [id, afterRestart(h) as Outgoing])),
);

/** By thread, what was typed there and never confirmed (handoff.ts Typed). */
const typed = new Kept<Record<string, Typed>>("observatory.home.typed", record<Typed>((t) => typeof t.text === "string" && !!t.before));
const setTyped = (agent: string, t: Typed | undefined) =>
  typed.set((s) => {
    const { [agent]: _, ...rest } = s;
    return t ? { ...rest, [agent]: t } : rest;
  });

/** Whether an answer typed from Home still sits at `agent`'s prompt, where
 *  another would land on top of it. */
export async function stuckAtPrompt(agent: string): Promise<boolean> {
  const t = typed.get()[agent];
  return !!t && stillThere(t, await ports.look(agent, t.text));
}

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
    return enqueue(getState().agents[id], text, { stay: true, onlyNow: true });
  },
  async look(id, text) {
    const agent = getState().agents[id];
    if (!agent) return NO_TRACE;
    const log = await transcriptOf(agent);
    // Asleep, it has no prompt to hold anything.
    const rows = agent.alive ? await readScreen(agent).catch(() => null) : [];
    const a = getState().agents[id];
    return traceOf(text, log && { session: agent.session_id ?? null, entries: log.entries }, rows && (agent.alive ? inputBox(rows) : []), a ? { status: a.status, at: a.status_changed_at } : null);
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
  if (h.phase === "sending" && h.before) setTyped(h.agent, { text: h.text, n: h.shown.n, before: h.before });
  // Nothing was typed after all: what was there before still stands.
  if (h.phase === "failed" && was.phase === "sending") setTyped(h.agent, h.prior);
  if (h.phase === "sent") setTyped(h.agent, undefined);
  if (h.phase === "sent" && was.phase !== "sent") arrived(now, was.phase === "unknown" || was.phase === "checking");
  if (h.phase === "failed") counts.note("home.send", { ok: false, step: was.phase === "checking" ? "check" : "deliver" });
  if (h.phase === "unknown" && was.phase !== "unknown") counts.note("home.send", { ok: false, step: "confirm" });
  if (h.phase === "changed" || h.phase === "elsewhere") recheck([h.agent]);
  outgoing.set((s) => {
    const { [h.agent]: _, ...rest } = s;
    return h.phase === "sent" ? rest : { ...rest, [h.agent]: now };
  });
}

/** `late`: counted already, as one that couldn't be confirmed. */
function arrived(h: Outgoing, late: boolean) {
  answered.add(replyKey(h.agent, h.shown.n));
  recordRow({ id: h.agent, name: h.name, question: h.question, said: h.said, at: Date.now() });
  // Not words written since for something else.
  if (JSON.stringify(answerOf(h.agent)) === JSON.stringify(h.answer)) {
    if (h.left) setAnswer(h.agent, () => h.left!);
    else forgetAnswer(h.agent);
  }
  if (looked.get()[h.agent]?.of === h.shown.of) forgetLook(h.agent);
  counts.thread(h.key, inWindow(h.agent) ? Date.now() : (opened.get(h.agent) ?? 0));
  counts.sent(h.key);
  if (!late) counts.note("home.send");
  const { run } = getDesk();
  setDesk({ run: { ...run, sent: run.sent + 1 } });
}

/** Send an answer; the card shows how it goes. */
export async function sendAnswer(o: Omit<Outgoing, "id" | "phase" | "at">) {
  const was = outgoing.get()[o.agent];
  // One that may have arrived is looked for first, never sent over.
  if (was && (underWay(was.phase) || (was.phase === "unknown" && wasFor(was, o.key, o.shown.n)))) return;
  const h: Outgoing = { ...o, prior: typed.get()[o.agent], id: `${o.agent}-${Date.now()}`, phase: "checking", at: Date.now() };
  outgoing.set((s) => ({ ...s, [o.agent]: h }));
  const got = await handOff(h, ports);
  // Another page had this thread's answer on its way: nothing of ours went.
  if (got.phase === "checking") put({ ...h, phase: "failed", why: "Another answer to this thread is on its way" });
}

const looking = new Set<string>();
/** Look for one that's unconfirmed. Nothing is sent. */
export async function checkAgain(agent: string) {
  const h = outgoing.get()[agent];
  if (h?.phase !== "unknown" || looking.has(h.id)) return;
  looking.add(h.id);
  try {
    await lookAgain(h, ports);
  } finally {
    looking.delete(h.id);
  }
}

/** Whether `h` answered this very asking: once the thread has replied again,
 *  what became of it no longer stands in the way. */
export const wasFor = (h: Outgoing, key: string, n: number) => h.key === key && h.shown.n === n;

/** You've looked in the thread and it isn't there: it can be answered again. */
export function notThere(agent: string) {
  const h = outgoing.get()[agent];
  if (h?.phase === "unknown" && h.checked) outgoing.set((s) => ({ ...s, [agent]: { ...h, phase: "failed", why: "You looked, and it isn't in the thread" } }));
}

/** What's written for reply `n` on Home asks for changes, so with a pick, or
 *  one filled in for you, it would say the opposite. */
export const wantsChanges = (agent: string, n: number) => {
  const l = looked.get()[agent];
  return !!l?.changes && l.n === n && !!answerOf(agent).draft.trim();
};

/** Whether Decisions must leave reply `n` of `agent` alone, and says so: an
 *  answer to it from Home is on its way, or may have arrived. */
export function homeHolds(agent: string, n: number): boolean {
  const home = { label: "Home", run: () => (chooseMode("decide"), setState({ view: "home" })) };
  if (wantsChanges(agent, n)) {
    flash("You're asking for changes to this on Home. Send that there, or go back to its options", 8000, home);
    return true;
  }
  const h = outgoing.get()[agent];
  if (!h || (!underWay(h.phase) && (h.phase !== "unknown" || h.shown.n !== n))) return false;
  if (underWay(h.phase)) flash("Your answer from Home is on its way to this thread");
  else {
    void checkAgain(agent);
    flash("Your answer from Home may have arrived. Check it there before it goes again", 8000, home);
  }
  return true;
}

/** Its card is done with (the question changed, or it was put off). */
export const dropOutgoing = (agent: string) =>
  outgoing.set((s) => (s[agent] && !underWay(s[agent].phase) && s[agent].phase !== "unknown" ? Object.fromEntries(Object.entries(s).filter(([id]) => id !== agent)) : s));

/** When each thread was last opened, from anywhere, for the count of answers
 *  that needed it. */
const opened = new Map<string, number>();
let watching = false;
/** From the first time Home is up: an unconfirmed one is looked for when its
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
      if (h.phase !== "unknown" || moved.get(h.id) === at) continue;
      moved.set(h.id, at);
      void checkAgain(h.agent);
    }
  };
  // A moment for its log to have it.
  const soon = () => {
    if (!timer && Object.values(outgoing.get()).some((h) => h.phase === "unknown")) timer = setTimeout(run, 4_000);
  };
  let at: string | null = null;
  subscribe(() => {
    const { view, selectedSession: sel } = getState();
    const open = view === "sessions" && sel && "Agent" in sel ? sel.Agent : null;
    if (open && open !== at) opened.set(open, Date.now());
    at = open;
    soon();
  });
  outgoing.subscribe(soon);
  soon();
}
