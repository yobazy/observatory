// Everything the phone sends a thread as a message (S84), on every paired
// machine, keyed `hostId/agentId`. The words are taken at the tap and the
// message shows at once as your bubble; from then on it's the outbox's, not
// the screen's: it goes on if you leave the thread or the app drops its
// connection, and it's never typed twice. Each message: Sending… (while it's
// waited on: the machine coming back, a card's re-read, a sleeping thread
// waking, the keys going in), then Sent (its Enter reached the terminal),
// then gone once the thread's transcript has its own copy. One held for the
// end of a turn (a lead's chat, comments, as S77's outbox did) says "Goes
// when its turn ends", and goes with the others held with it as one
// message. One that failed says "Not sent" with Retry and Edit.
//
// Never twice: one message per thread is in flight at a time; a second tap
// with the same words while the first hasn't gone is the first; a message
// waits for its machine to be reached before a key goes; and when the
// connection drops with its keys in flight, the reconnect settles it before
// anything is typed again: its copy in the transcript means it went; Enter
// lost on a thread at rest sends only Enter (the words are in its input);
// the words themselves lost is "Not sent", since they may be in its input,
// and you choose. Kept while the app runs. Free of React Native: the tests
// drive it with a fake socket.
//
// Never stuck: every step has a time limit (a machine busy past it, or one
// that never answers, is "Not sent" naming the step: "mac didn't answer
// while checking the card"), a card's check that an older server can't do
// is skipped, and one stuck a while before any key went can be cancelled
// (back to the box, unsent) or tried again.
//
// Photos and videos still going up when it's sent (attachments.ts) are the
// message's: it says "uploading" and waits for them (for their machine, too,
// when it's out of reach), then goes with their paths after its words. One
// that fails to go up fails the message; Retry sends it up again.
import { useEffect, useSyncExternalStore } from "react";
import type { Agent } from "@shared/nebula/types";
import { heldAtPrompt, type Entry } from "@shared/nebula/transcript";
import { BOOTING_MS } from "@shared/nebula/queuegate";
import { promptKeys } from "@shared/nebula/typed";
import { conn } from "./conns";
import { errText } from "./hostClient";
import { getApp, liveOf, online, subscribe } from "./store";
import { draftOf, putBack, setDraft } from "./drafts";
import { attachmentsOf, claim, onAttachments, release, retryAttachments, unsentOf } from "./attachments";
import { shellQuote, withPath } from "@shared/nebula/drafts";
import { sizeFor } from "./termSize";
import { toast } from "./toast";
import { track } from "@/metrics/track";

export type OutState = "held" | "sending" | "sent" | "failed";
/** "now": typed in as soon as it can be (the reader; a working Claude Code
 *  queues it itself). "turn": held while the thread works or waits on a
 *  prompt, and goes when its turn ends (a lead's chat, comments). */
export type Policy = "now" | "turn";
/** Where a sending message is: waiting its turn, its machine out of reach,
 *  its photos going up, its thread at a prompt that typing would answer, a
 *  card read again, the thread waking, its words going in, its Enter. */
export type Step = "queued" | "offline" | "upload" | "prompt" | "check" | "wake" | "type" | "enter";

export interface OutItem {
  id: string;
  hostId: string;
  agentId: string;
  /** What goes, exactly as it was at the tap (several held ones joined). */
  text: string;
  /** What Edit puts back in the box (a card's note, not its picks). */
  draft: string;
  /** The box Edit puts it back in, when not the thread's reply box (a
   *  Decisions card's own note, Decisions round 2). */
  box: string | null;
  /** The transcript's last entry when it was sent: its copy comes after. */
  after: number;
  /** The card it answers, when it does (S80). */
  card: number | null;
  /** How a row names it ("1 A · 2 B", "Go ahead"). */
  label: string | null;
  policy: Policy;
  state: OutState;
  step: Step | null;
  /** Its words are in the terminal's input: only Enter is left. */
  typed: boolean;
  /** The connection dropped with this in flight: settled on reconnect. */
  unsure: "type" | "enter" | null;
  error: string | null;
  at: number;
  /** When this try began (the tap, or the last Retry): stuck past STUCK_MS, it offers Cancel and Retry. */
  since: number;
  /** Time spent on the card's check so far, over tries cut short by a drop. */
  checked: number;
  sentAt: number | null;
  /** For the metrics: reader, lead, home, comment, quick. */
  via: string;
  /** Photos and videos it waits on to go up (attachments.ts); their paths join its text once they're there. */
  attach: string[];
}

export interface SendOpts {
  after?: number;
  card?: number;
  label?: string;
  draft?: string;
  /** Where Edit puts `draft` back, when not the thread's reply box. */
  box?: string;
  via?: string;
  /** Run before a key goes; throwing stops it (a card that changed). */
  check?: () => Promise<void>;
  onSent?: () => void;
  onFail?: (error: string) => void;
  /** Edit: put back what isn't words (a card's picks). */
  onEdit?: () => void;
  /** Photos and videos still going up, which it carries (attachments.ts). */
  attach?: string[];
}

/** Hands a message to the outbox for one thread, as the reader or a lead's chat sends. */
export type Deliver = (text: string, opts?: SendOpts) => OutItem;

type Hooks = Pick<SendOpts, "check" | "onSent" | "onFail" | "onEdit">;

/** The clock, the pauses between keys and the steps' time limits, which the tests replace. */
export const timing = {
  now: () => Date.now(),
  wait: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  /** Call `fn` in `ms`; returns the cancel. */
  timer: (fn: () => void, ms: number): (() => void) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
};

const SENT_GONE_MS = 10 * 60_000;
const NO_LOG_GONE_MS = 5_000;
const WAKE_MS = 20_000;
/** A card's check (its thread read again), over all its tries. */
export const CHECK_MS = 20_000;
/** Its words, or its Enter, acknowledged by the machine. */
export const KEY_MS = 15_000;
/** Stuck this long, a message offers Cancel (before a key went) and Retry. */
export const STUCK_MS = 10_000;

const lists = new Map<string, OutItem[]>();
const hooks = new Map<string, Hooks[]>();
/** The try in flight for each thread: its message and a token, so a Retry
 *  can start afresh while a stuck try is still out. */
const inflight = new Map<string, { id: string; token: number }>();
let nextToken = 1;
/** When each thread's log last said its turn ended, and when the phone last typed it something (S77). */
const ended = new Map<string, number>();
const typedAt = new Map<string, number>();
const subs = new Set<() => void>();
const EMPTY: OutItem[] = [];
let nextId = 1;
let watching = false;

const changed = () => subs.forEach((f) => f());
const keyOf = (hostId: string, agentId: string) => `${hostId}/${agentId}`;
const listOf = (key: string) => lists.get(key) ?? EMPTY;
const liveAgent = (hostId: string, agentId: string): Agent | undefined => liveOf(getApp(), hostId).world.agents[agentId];
const pending = (i: OutItem) => i.state === "held" || i.state === "sending";

function find(id: string): OutItem | undefined {
  for (const l of lists.values()) {
    const it = l.find((i) => i.id === id);
    if (it) return it;
  }
}

function patch(id: string, change: Partial<OutItem>): OutItem | undefined {
  const it = find(id);
  if (!it) return;
  const key = keyOf(it.hostId, it.agentId);
  const next = { ...it, ...change };
  lists.set(
    key,
    listOf(key).map((i) => (i.id === id ? next : i)),
  );
  changed();
  return next;
}

function remove(id: string) {
  const it = find(id);
  if (!it) return;
  const key = keyOf(it.hostId, it.agentId);
  const left = listOf(key).filter((i) => i.id !== id);
  if (left.length) lists.set(key, left);
  else lists.delete(key);
  hooks.delete(id);
  changed();
}

/** Whether a message typed now would land as a new turn: not while it works
 *  on one, starts up, or sits on a prompt that typing would answer. A turn
 *  its log says has ended counts as rest though nebula still says running
 *  (its subagents are out), as the desktop's queue has it. A fresh thread
 *  past its boot (BOOTING_MS, queuegate.ts) never had a turn and waits for
 *  its first, as the desktop's queue takes it: the assistant (S97) starts
 *  with no prompt and stays fresh until you text it. */
export const atRest = (hostId: string, a: Pick<Agent, "id" | "status" | "archived" | "status_changed_at">) =>
  !a.archived &&
  (a.status !== "fresh" || timing.now() - a.status_changed_at >= BOOTING_MS) &&
  a.status !== "needs_feedback" &&
  (a.status !== "running" || heldAtPrompt(a, ended.get(keyOf(hostId, a.id)), typedAt.get(keyOf(hostId, a.id)) ?? 0, timing.now()));

/** Its log says its turn ended at `at` (ms): what's held may go. */
export function noteTurnEnded(hostId: string, agentId: string, at: number | null | undefined) {
  const key = keyOf(hostId, agentId);
  if (!at || ended.get(key) === at) return;
  ended.set(key, at);
  pump();
}

/** Hand `text` to the outbox for `agent` on `hostId`: shown at once, sent
 *  as soon as it can be. The same words again while they haven't gone are
 *  the same message. */
export function enqueue(hostId: string, agent: Pick<Agent, "id" | "status" | "archived" | "status_changed_at">, text: string, opts: SendOpts & { policy: Policy }): OutItem {
  const key = keyOf(hostId, agent.id);
  const twin = opts.attach?.length ? undefined : listOf(key).find((i) => pending(i) && i.text === text && !i.attach.length);
  if (twin) return twin;
  const live = liveAgent(hostId, agent.id) ?? agent;
  // Held: its thread is busy, or something said before it hasn't gone yet
  // (it would land mid-turn).
  const hold = opts.policy === "turn" && (!atRest(hostId, live) || listOf(key).some(pending));
  const it: OutItem = {
    id: `o${nextId++}`,
    hostId,
    agentId: agent.id,
    text,
    draft: opts.draft ?? text,
    box: opts.box ?? null,
    after: opts.after ?? -1,
    card: opts.card ?? null,
    label: opts.label ?? null,
    policy: opts.policy,
    state: hold ? "held" : "sending",
    step: hold ? null : "queued",
    typed: false,
    unsure: null,
    error: null,
    at: timing.now(),
    since: timing.now(),
    checked: 0,
    sentAt: null,
    via: opts.via ?? (opts.policy === "turn" ? "lead" : "reader"),
    attach: opts.attach ?? [],
  };
  lists.set(key, [...listOf(key), it]);
  hooks.set(it.id, [{ check: opts.check, onSent: opts.onSent, onFail: opts.onFail, onEdit: opts.onEdit }]);
  changed();
  watch();
  pump();
  return it;
}

/** The reader's Deliver: typed into the thread as soon as it can be (a
 *  working Claude Code queues it itself), woken first when it's asleep. */
export const replyDeliver =
  (hostId: string, agent: Pick<Agent, "id" | "status" | "archived" | "status_changed_at">): Deliver =>
  (text, opts = {}) =>
    enqueue(hostId, agent, text, { ...opts, policy: "now" });

/** Send what's in the thread's reply box (`hostId/agentId`'s draft) through
 *  `deliver`: the words are taken and the box cleared in the same moment,
 *  so whatever is typed next is the next message, and a second tap finds
 *  the box empty. */
export function sendFromBox(hostId: string, agentId: string, deliver: Deliver, opts: SendOpts = {}): OutItem | null {
  const key = keyOf(hostId, agentId);
  const said = draftOf(key).trim();
  // Photos still going up are the message's too, and are a message on their own.
  const attach = unsentOf(key).map((a) => a.id);
  if (!said && !attach.length) return null;
  setDraft(key, "");
  const it = deliver(said, attach.length ? { ...opts, attach } : opts);
  claim(attach, it.id);
  return it;
}

/** Try a failed message again. Its words already in the terminal's input
 *  get only Enter. One still sending that's stuck before a key went starts
 *  over (the stuck try is let go: whatever it hears back is ignored). */
export function retry(id: string) {
  const it = find(id);
  if (!it) return;
  if (it.state === "sending" && canCancel(it)) {
    const key = keyOf(it.hostId, it.agentId);
    if (inflight.get(key)?.id === id) inflight.delete(key);
  } else if (it.state !== "failed") return;
  retryAttachments(it.attach);
  patch(id, { state: "sending", step: "queued", error: null, unsure: null, since: timing.now(), checked: 0 });
  pump();
}

/** Whether Cancel can take it back: nothing of it typed yet, and no key in
 *  flight (its photos may still be going up). */
export const canCancel = (it: OutItem) => (it.state === "sending" || it.state === "held") && !it.typed && it.unsure === null && it.step !== "type" && it.step !== "enter";

/** Take back a message stuck before any key went: out of the outbox, its
 *  words back in the box and a card's picks back on the card, as Edit does. */
export function cancel(id: string) {
  const it = find(id);
  if (!it || !canCancel(it)) return;
  const key = keyOf(it.hostId, it.agentId);
  if (inflight.get(key)?.id === id) inflight.delete(key);
  takeBack(it);
  pump();
}

/** Whether a message to `hostId` is on its way: the Decisions tab holds its
 *  own reads of that machine meanwhile, so the send isn't queued behind them. */
export const sendingTo = (hostId: string) => [...lists.values()].some((l) => l.some((i) => i.hostId === hostId && i.state === "sending" && i.step !== "offline"));

/** Take a failed (or held) message back into its thread's reply box, before
 *  anything typed there since; its picks, for a card, back on the card. */
export function editBack(id: string) {
  const it = find(id);
  if (!it || !(it.state === "failed" || it.state === "held")) return;
  takeBack(it);
}

function takeBack(it: OutItem) {
  const { id } = it;
  const key = it.box ?? keyOf(it.hostId, it.agentId);
  putBack(key, it.draft);
  const hs = hooks.get(id) ?? [];
  remove(id);
  // Its photos still going up are the box's again.
  claim(it.attach, null);
  hs.forEach((h) => h.onEdit?.());
}

/** The thread's transcript as read: a message whose copy it has is done,
 *  and its bubble gives way to the copy. `null`: it has no log to read, so
 *  a sent one goes after a moment. Each copy settles one message. */
export function noteTranscript(hostId: string, agentId: string, entries: Entry[] | null | undefined) {
  if (entries === undefined) return;
  const key = keyOf(hostId, agentId);
  const now = timing.now();
  let floor = -1;
  for (const it of listOf(key)) {
    if (it.after < floor) patch(it.id, { after: floor });
    const after = Math.max(it.after, floor);
    const went = it.state === "sent" || it.typed || it.unsure !== null;
    if (!went) continue;
    if (entries === null) {
      if (it.state === "sent" && now - (it.sentAt ?? now) > NO_LOG_GONE_MS) remove(it.id);
      continue;
    }
    const copy = entries.find((e) => e.kind === "you" && e.n > after && sameWords(e.text, it.text));
    if (copy) {
      floor = copy.n;
      if (it.state !== "sent") hooksOf(it.id).forEach((h) => h.onSent?.());
      remove(it.id);
    }
  }
}

/** Two messages say the same, ignoring how the CLI spaced or wrapped them. */
export function sameWords(a: string, b: string): boolean {
  const x = a.replace(/\s+/g, " ").trim();
  const y = b.replace(/\s+/g, " ").trim();
  if (x === y) return true;
  // A long paste the CLI logged slightly otherwise: the same opening.
  return x.length >= 60 && y.length >= 60 && x.slice(0, 60) === y.slice(0, 60);
}

/** One thread's messages, oldest first. */
export const outboxOf = (hostId: string, agentId: string) => listOf(keyOf(hostId, agentId));

/** The words held for the end of its turn. */
export const heldFor = (hostId: string, agentId: string) =>
  outboxOf(hostId, agentId)
    .filter((i) => i.state === "held")
    .map((i) => i.text);

const listen = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export const useOutbox = (hostId: string, agentId: string) => useSyncExternalStore(listen, () => outboxOf(hostId, agentId), () => outboxOf(hostId, agentId));

/** Threads whose conversation is on screen: a failure there shows on its
 *  bubble, so it isn't also said in a toast over its Retry and Edit. */
const shown = new Map<string, number>();

/** useOutbox, for the screen that shows the thread's conversation. */
export function useShownOutbox(hostId: string, agentId: string) {
  useEffect(() => {
    const key = keyOf(hostId, agentId);
    shown.set(key, (shown.get(key) ?? 0) + 1);
    return () => {
      const n = (shown.get(key) ?? 1) - 1;
      if (n > 0) shown.set(key, n);
      else shown.delete(key);
    };
  }, [hostId, agentId]);
  return useOutbox(hostId, agentId);
}

/** What a thread's row says of it: a message still going, held, or not sent. */
export function markOf(hostId: string, agentId: string): "sending" | "held" | "failed" | null {
  const l = outboxOf(hostId, agentId);
  if (l.some((i) => i.state === "failed")) return "failed";
  if (l.some((i) => i.state === "sending")) return "sending";
  if (l.some((i) => i.state === "held")) return "held";
  return null;
}

export const useSendMark = (hostId: string | undefined, agentId: string) =>
  useSyncExternalStore(listen, () => (hostId ? markOf(hostId, agentId) : null), () => (hostId ? markOf(hostId, agentId) : null));

const hooksOf = (id: string) => hooks.get(id) ?? [];

function watch() {
  if (watching) return;
  watching = true;
  // A machine coming back, a thread coming to rest: what waits may go.
  subscribe(() => {
    if (lists.size) pump();
  });
  // A photo it waits on going up, or failing to.
  onAttachments(() => {
    if (lists.size) pump();
  });
}

/** Start the next message for every thread that has one and none in flight. */
export function pump() {
  const now = timing.now();
  for (const key of [...lists.keys()]) {
    for (const it of listOf(key)) if (it.state === "sent" && now - (it.sentAt ?? now) > SENT_GONE_MS) remove(it.id);
    if (!inflight.has(key)) startNext(key);
  }
}

function startNext(key: string) {
  const items = listOf(key);
  if (!items.some(pending)) return;
  const { hostId, agentId } = items[0];
  const live = liveOf(getApp(), hostId);
  const a = live.world.agents[agentId];
  if (live.world.loaded && (!a || a.archived)) {
    for (const it of items.filter(pending)) fail(it.id, "That thread isn't there any more.");
    return;
  }
  // Messages already going go first; held ones wait for the turn to end.
  let next = items.find((i) => i.state === "sending");
  if (!next) {
    if (!a || !atRest(hostId, a)) return;
    next = joinHeld(key);
  }
  if (next.attach.length && !gathered(next)) return;
  if (!online(getApp(), hostId) || !a) {
    if (next.step !== "offline") patch(next.id, { step: "offline" });
    return;
  }
  // At a prompt its words and Enter would answer it: it waits for you to.
  // One whose keys were in flight when the connection dropped is settled first.
  if (next.unsure === null && a.status === "needs_feedback") {
    if (next.step !== "prompt") patch(next.id, { step: "prompt" });
    return;
  }
  const token = nextToken++;
  inflight.set(key, { id: next.id, token });
  void run(next.id, token).finally(() => {
    if (inflight.get(key)?.token === token) inflight.delete(key);
    pump();
  });
}

/** Whether a message's photos are all up: then their paths join its text
 *  (and what Edit puts back) and it may go. One that failed fails it. */
function gathered(it: OutItem): boolean {
  const got = attachmentsOf(it.attach);
  const failed = got.find((a) => a.state === "failed");
  if (failed) {
    fail(it.id, `${failed.name} didn't go up: ${failed.error ?? "it failed"}`);
    return false;
  }
  if (got.some((a) => a.state !== "done")) {
    const step = online(getApp(), it.hostId) ? "upload" : "offline";
    if (it.step !== step) patch(it.id, { step });
    return false;
  }
  const paths = got.map((a) => shellQuote(a.path!));
  const join = (t: string) => paths.reduce(withPath, t);
  const ids = it.attach;
  patch(it.id, { text: join(it.text), draft: join(it.draft), attach: [] });
  // After this try is under way: letting them go pumps again.
  queueMicrotask(() => release(ids));
  return true;
}

/** The held messages at the front go as one, joined as the desktop's queue
 *  joins them; one with a check (a card's answer) goes on its own. */
function joinHeld(key: string): OutItem {
  const held = listOf(key).filter((i) => i.state === "held");
  const group = [held[0]];
  if (!hooksOf(held[0].id).some((h) => h.check)) for (const it of held.slice(1)) if (!hooksOf(it.id).some((h) => h.check)) group.push(it);
  const [first, ...rest] = group;
  const joined = rest.length ? { text: group.map((i) => i.text).join("\n\n"), draft: group.map((i) => i.draft).join("\n\n"), label: null } : {};
  hooks.set(first.id, group.flatMap((i) => hooksOf(i.id)));
  for (const it of rest) {
    hooks.delete(it.id);
    lists.set(
      key,
      listOf(key).filter((i) => i.id !== it.id),
    );
  }
  return patch(first.id, { ...joined, state: "sending", step: "queued" })!;
}

/** A step's time limit ran out with the machine still connected. */
class TimedOut extends Error {}

/** `p`, or TimedOut after `ms`. */
function within<T>(ms: number, p: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = timing.timer(() => reject(new TimedOut()), ms);
    p.then(
      (v) => (stop(), resolve(v)),
      (e) => (stop(), reject(e)),
    );
  });
}

const machineName = (hostId: string) => getApp().hosts.find((h) => h.id === hostId)?.name ?? "Its machine";

/** Type one message in and press Enter, waking its thread first. `token`
 *  is this try's: a Retry or Cancel meanwhile lets it go, and from then on
 *  it does nothing more. */
async function run(id: string, token: number) {
  const start = find(id);
  if (!start) return;
  const { hostId, agentId } = start;
  const key = keyOf(hostId, agentId);
  const c = conn(hostId);
  const session = { Agent: agentId };
  const name = machineName(hostId);
  const mine = () => inflight.get(key)?.token === token && !!find(id);
  let release: (() => void) | null = null;
  try {
    if (start.unsure && (await settle(start))) return;
    if (!mine()) return;
    let it = find(id)!;
    if (!it.typed) {
      for (const h of hooksOf(id)) {
        if (!h.check) continue;
        const left = CHECK_MS - find(id)!.checked;
        if (left <= 0) return fail(id, `${name} didn't answer while checking the card.`);
        patch(id, { step: "check" });
        const began = timing.now();
        try {
          await within(left, h.check());
        } catch (e) {
          if (!mine()) return;
          if (!upNow(hostId)) {
            // Cut short by the connection: checked again once it's back.
            patch(id, { step: "offline", checked: find(id)!.checked + timing.now() - began });
            return;
          }
          if (e instanceof TimedOut) return fail(id, `${name} didn't answer while checking the card.`);
          throw e;
        }
        if (!mine()) return;
      }
      if (!liveAgent(hostId, agentId)?.alive) {
        patch(id, { step: "wake" });
        const woke = await wake(hostId, agentId, mine);
        release = woke.release;
        if (!mine()) return;
        if (!woke.ok) return void patch(id, { step: "offline" });
      }
      // The check or the waking took a while: it may have stopped to ask since.
      if (liveAgent(hostId, agentId)?.status === "needs_feedback") return void patch(id, { step: "prompt" });
      it = patch(id, { step: "type" })!;
      if (!upNow(hostId)) return void patch(id, { step: "offline" });
      typedAt.set(key, timing.now());
      try {
        await within(KEY_MS, c.sendInput(session, promptKeys(liveAgent(hostId, agentId)?.kind, it.text)));
      } catch (e) {
        if (e instanceof TimedOut) return fail(id, `${name} didn't answer as it was typed, so it may be in its terminal's input. Check, then Retry or Edit.`);
        return lost(id, "type", e);
      }
      patch(id, { typed: true });
      // Enter on its own, a moment later, so the CLI reads it as submit.
      await timing.wait(150);
    }
    patch(id, { step: "enter" });
    if (!upNow(hostId)) return void patch(id, { step: "offline" });
    try {
      await within(KEY_MS, c.sendInput(session, "\r"));
    } catch (e) {
      if (e instanceof TimedOut) return fail(id, `${name} didn't answer as Enter went, so it may have gone. Check the thread, then Retry (only Enter goes) or Edit.`);
      return lost(id, "enter", e);
    }
    done(id);
  } catch (e) {
    if (mine()) fail(id, errText(e));
  } finally {
    release?.();
  }
}

const upNow = (hostId: string) => liveOf(getApp(), hostId).socket === "up";

/** It reached the terminal: Sent, until the transcript's copy replaces it. */
function done(id: string) {
  const it = patch(id, { state: "sent", step: null, unsure: null, error: null, typed: true, sentAt: timing.now() });
  if (!it) return;
  track("action", "reply.send", { ok: true, via: it.via }, it.hostId);
  hooksOf(id).forEach((h) => h.onSent?.());
}

function fail(id: string, error: string) {
  const it = patch(id, { state: "failed", step: null, error });
  if (!it) return;
  track("action", "reply.send", { ok: false, via: it.via, step: it.unsure ?? undefined }, it.hostId);
  hooksOf(id).forEach((h) => h.onFail?.(error));
  if (shown.has(keyOf(it.hostId, it.agentId))) return;
  const name = liveAgent(it.hostId, it.agentId)?.name ?? "the thread";
  toast(`Not sent to ${name}: ${error}`, 4_000);
}

/** A request refused with the connection up is a plain failure; one lost
 *  with the connection is left for the reconnect to settle. */
function lost(id: string, step: "type" | "enter", e: unknown) {
  const it = find(id);
  if (!it) return;
  if (it.hostId && upNow(it.hostId)) return fail(id, errText(e));
  patch(id, { unsure: step, step: "offline" });
}

/** Back after a drop with its keys in flight: whether they arrived, from its
 *  transcript and its state, before anything is typed again. True when
 *  that settled it. */
async function settle(it: OutItem): Promise<boolean> {
  const a = liveAgent(it.hostId, it.agentId);
  let t: { entries: Entry[] } | null = null;
  try {
    if (a) t = await within(KEY_MS, conn(it.hostId).readTranscript(a, it.after >= 0 ? it.after : null));
  } catch {
    // Gone again: settled next time.
    if (!upNow(it.hostId)) return true;
  }
  if (t?.entries.some((e) => e.kind === "you" && e.n > it.after && sameWords(e.text, it.text))) {
    done(it.id);
    return true;
  }
  if (it.unsure === "enter") {
    // Working on it: its Enter went. At rest, the words wait in its input.
    if (a && (a.status === "running" || a.status === "needs_feedback")) {
      done(it.id);
      return true;
    }
    patch(it.id, { typed: true, unsure: null });
    return false;
  }
  fail(it.id, "The connection dropped as it went, so it may be in its terminal's input. Check, then Retry or Edit.");
  return true;
}

/** A thread asleep (reaped when idle) is woken by attaching it, and typed to
 *  once its CLI has had a moment to come up, as the desktop's followUp does.
 *  Not ok: its machine went out of reach, or the try was let go. */
async function wake(hostId: string, agentId: string, mine: () => boolean): Promise<{ ok: boolean; release: () => void }> {
  const c = conn(hostId);
  const session = { Agent: agentId };
  void c.attach(session, sizeFor(hostId, agentId)).catch(() => {});
  const release = () => void c.detach(session).catch(() => {});
  const deadline = timing.now() + WAKE_MS;
  while (!liveAgent(hostId, agentId)?.alive) {
    if (!online(getApp(), hostId) || !mine()) return { ok: false, release };
    if (timing.now() > deadline) {
      release();
      throw new Error(`${liveAgent(hostId, agentId)?.name ?? agentId} didn't start on ${machineName(hostId)}; try again once it's up`);
    }
    await timing.wait(300);
  }
  await timing.wait(2_500);
  return { ok: true, release };
}

/** The thread started a new log (/clear, a resume): its entries count from
 *  the start again, so a message's copy may be anywhere in it. */
export function noteNewLog(hostId: string, agentId: string) {
  for (const it of outboxOf(hostId, agentId)) if (it.after >= 0) patch(it.id, { after: -1 });
}

/** What keep.ts writes of a message that hasn't gone. */
export type KeptItem = Pick<OutItem, "hostId" | "agentId" | "text" | "draft" | "box" | "after" | "card" | "label" | "policy" | "typed" | "unsure" | "error" | "at" | "via"> & { files: number };

const KEPT_FOR_MS = 7 * 24 * 3600_000;

export const onOutbox = (f: () => void) => listen(f);

/** Every message that hasn't gone, to write down. */
export const unsentItems = (): KeptItem[] =>
  [...lists.values()]
    .flat()
    .filter((i) => i.state !== "sent")
    .map(({ hostId, agentId, text, draft, box, after, card, label, policy, typed, unsure, error, at, via, attach, state, step }) => ({
      ...{ hostId, agentId, text, draft, box, after, card, label, policy, typed, error: state === "failed" ? error : null, at, via, files: attach.length },
      // Its keys were going in as it was written: whether they arrived isn't known.
      unsure: unsure ?? (state === "sending" && step === "type" ? ("type" as const) : null),
    }));

/** Messages from before a restart, as "Not sent" with Retry and Edit. */
export function restoreUnsent(kept: KeptItem[]) {
  const now = timing.now();
  for (const { files, unsure, error, ...k } of kept) {
    if (!k.text.trim() || now - k.at > KEPT_FOR_MS) continue;
    const key = keyOf(k.hostId, k.agentId);
    const why =
      error ??
      (unsure || k.typed
        ? "The app closed as it went, so it may be in its terminal's input. Check, then Retry or Edit."
        : `The app closed before it went.${files ? " Attach its photos again." : ""}`);
    lists.set(key, [...listOf(key), { ...k, id: `o${nextId++}`, state: "failed", step: null, unsure, error: why, since: now, checked: 0, sentAt: null, attach: [] }]);
  }
  if (lists.size) watch();
  changed();
}

/** Forget everything (the tests). */
export function resetOutbox() {
  lists.clear();
  hooks.clear();
  inflight.clear();
  ended.clear();
  typedAt.clear();
  changed();
}
