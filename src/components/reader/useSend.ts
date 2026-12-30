// Sending from the Read view: your reply goes (or waits in the queue behind
// the turn, or is steered in mid-turn), shows in the thread as it's on its
// way, and comes back to the box if it couldn't go. Send & next then opens
// the next thread waiting on you. Queued messages go now from here too, one
// or all of them as one.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { flash, getState, setState } from "../../nebula/store";
import { enqueue, limitHeld, putQueue as setQueue, sendNow as typeNow, sendQueued, unqueue, type Queued } from "../../nebula/queue";
import { landedAt, letGoStale, onOutbox, outboxOf, putOutbox, type Outbox } from "../../nebula/outbox";
import { MISSING, pastesBlock } from "../../nebula/pastes";
import { copyingBlock } from "../../nebula/sendFiles";
import { draftFor, filesFor } from "../../nebula/drafts";
import { sendAllText, type SendHow } from "../../nebula/steer";
import type { Along } from "../blocks/useAlong";
import { workspaceFor } from "../../nebula/workspaceStore";
import { leadNote, withLeadNote } from "../../nebula/workspaceLead";
import { withFluidPlan } from "../../nebula/fluidPlanLine";
import { commandOf } from "../../nebula/command";
import { useWaiting } from "../../nebula/decisions";
import { readerAnswer } from "../../nebula/resolvedDecisions";
import { recordResolved } from "../../nebula/resolvedStore";
import type { Entry } from "../../nebula/transcript";
import type { Agent } from "../../nebula/types";
import type { Draft, Pointed } from "./useDraft";
import type { PasteBox } from "./Pastes";
import type { CardHow } from "./Queue";
import { NO_TAPS, type useDecisions } from "./useDecisions";

/** Send & next: the thread it opens starts in its reply box, for the next Tab. */
let focusBoxNext = false;
/** Whether this Read view was opened by Send & next; asking clears it. */
export function openedBySendNext(): boolean {
  const was = focusBoxNext;
  focusBoxNext = false;
  return was;
}
/** Threads answered with Send & next, by agent, at the status they had then:
 *  still listed as waiting until the daemon says they're working, they're
 *  passed over meanwhile rather than offered again. */
const justSent = new Map<string, number>();

/** Your reply on its way, until the thread's own copy of it lands
 *  (`landedN`), and whether the last turn in the log is under way (`live`,
 *  from `working`). Sent between turns, the thread says it's working before
 *  its log has your copy: the turn it's on isn't there yet, and the last one
 *  there stays finished, its changed files and folded work where they were.
 *  Steered in mid-turn, the turn under way is the last one. Held for the
 *  thread (outbox.ts), so it's still there after a look at the terminal. */
export function useOutbox(thread: string, entries: Entry[], working: boolean) {
  useState(() => letGoStale(thread, working, Date.now()));
  const outbox = useSyncExternalStore(onOutbox, () => outboxOf(thread));
  // Said again once it has gone, it keeps whether a turn was under way as it went.
  const setOutbox = (o: Omit<Outbox, "working"> | null) => {
    const was = outboxOf(thread);
    putOutbox(thread, o && { ...o, working: was?.at === o.at ? was.working : working });
  };
  // The thread's own copy of a reply you sent takes the Sending bubble's
  // place, which already rose in, so it doesn't rise a second time.
  const landedN = landedAt(outbox, entries);
  // Landed, it's done with once you leave; until then it's kept for your return.
  const landed = useRef<number | null>(null);
  landed.current = landedN === undefined ? null : outbox!.at;
  useEffect(() => () => void (landed.current !== null && outboxOf(thread)?.at === landed.current && putOutbox(thread, null)), [thread]);
  const ahead = !!outbox && landedN === undefined && !outbox.working;
  // Back to the one before, still on its way when another was queued behind it.
  const putBack = () => putOutbox(thread, landedN === undefined ? outbox : null);
  return { outbox, setOutbox, putBack, landedN, live: working && !ahead };
}

export function useSend(o: {
  studio?: boolean;
  agent: Agent;
  /** The reply on its way (useOutbox). */
  out: Omit<ReturnType<typeof useOutbox>, "live">;
  entries: Entry[];
  turnEndedAt: number | null;
  waiting: boolean;
  outgoing: string;
  /** The same without what goes along from the reply's blocks (useAlong.ts). */
  typed: string;
  along: Along;
  d: Draft;
  dec: ReturnType<typeof useDecisions>;
  pointed: Pointed | null;
  setPointed: (p: Pointed | null) => void;
  box: RefObject<HTMLTextAreaElement | null>;
  /** The long pastes the reply carries (Pastes.tsx). */
  pastes: PasteBox;
  queue: Queued[] | undefined;
  /** Follows the end again: what you send goes there. */
  follow: () => void;
  /** Your message leaves the box as a shape (useGlide). */
  morphFrom: (box: Element | null) => void;
  showReply: (n: number) => void;
}) {
  const { agent, entries, turnEndedAt, dec } = o;
  // A reply on its way, shown in the thread until the agent's copy lands.
  const { outbox, setOutbox, putBack, landedN } = o.out;
  // The next thread waiting on you, as Decisions lists them: Send & next
  // answers this one and opens that, so a round of answers needs no hunting.
  // Taken in the list's order from where this thread is, so skipping goes on
  // down the list rather than back and forth between the top two.
  const waitingNow = useWaiting();
  const nextUp = useMemo(() => {
    const order = (waitingNow ?? []).filter((w) => !w.lead && !w.agent.archived && justSent.get(w.agent.id) !== w.agent.status_changed_at);
    const i = order.findIndex((w) => w.agent.id === agent.id);
    if (i < 0) return order[0] ?? null;
    return order.length > 1 ? order[(i + 1) % order.length] : null;
  }, [waitingNow, agent.id]);
  // A send under way: a second ⌘↵ mustn't leave before it's known to have gone.
  const sending = useRef(false);
  const lastEntry = () => (entries.length ? entries[entries.length - 1].n : -1);
  const goNext = () => {
    if (!nextUp || sending.current) return;
    focusBoxNext = true;
    const a = nextUp.agent;
    setState((st) => ({ selectedProject: st.worktrees[a.worktree_id]?.project_id ?? st.selectedProject, selectedSession: { Agent: a.id } }));
  };
  // `block`: what a block in the reply says (a form's answers), after the rest.
  // Anything else you'd put in its blocks goes too, as your picks do.
  const send = async (thenNext = false, how?: SendHow, block = "") => {
    const message = block ? [o.typed, block, o.along.beside(block)].filter(Boolean).join("\n\n") : o.outgoing;
    const task = agent.kind === "claude" || agent.kind === "codex";
    const ws = task ? workspaceFor(getState(), agent) : undefined;
    const planned = o.studio && ws && !block && (!how || how === "send") && !o.queue?.length && o.d.draft.trim() ? withFluidPlan(message, entries) : message;
    const text = ws?.lead === agent.id ? withLeadNote(planned, leadNote(getState(), ws), entries) : planned;
    if (sending.current) return text ? flash(`Your last message to ${agent.name} is still going. Press ↵ again once it has.`) : undefined;
    const { stale, latest } = dec;
    // A decision changed after you tapped it: its answer doesn't go, and
    // nothing else does either until you've picked on what's up now. (Once
    // you've spoken since the reply, there's nothing up to answer.)
    if (stale.length && latest >= 0) {
      dec.setTapped((was) => ({
        ...was,
        picks: Object.fromEntries(Object.entries(was.picks).filter(([n]) => !stale.includes(Number(n)))),
        seen: Object.fromEntries(Object.entries(was.seen).filter(([n]) => !stale.includes(Number(n)))),
      }));
      dec.setChanged((c) => ({ entry: latest, ns: [...new Set([...(c.entry === latest ? c.ns : []), ...stale])], flash: c.flash + 1 }));
      o.showReply(latest);
      const which = stale.length === 1 ? `Decision ${stale[0]} changed` : `Decisions ${stale.join(", ")} changed`;
      flash(
        dec.latestCard?.asks.length
          ? `${which} before your answer went. Here's the new version: pick again.`
          : "The reply you were answering changed before your answer went. Nothing was sent.",
        6000,
      );
      return;
    }
    // Nothing to send skips to the next, unless you'd pointed at something.
    if (thenNext && !text) return o.pointed ? undefined : goNext();
    if (!text || o.waiting) return;
    // A paste still saving, or lost since, or a file still being copied: not yet.
    const held = pastesBlock(o.pastes.list) ?? copyingBlock(agent.id);
    if (held) return void flash(held, 4000);
    sending.current = true;
    if (o.pastes.list.length && !(await o.pastes.check())) {
      sending.current = false;
      return void flash(MISSING, 6000);
    }
    // The decisions it answers, for Decisions' Resolved, as an answer sent from there is.
    const answers = readerAnswer(dec.latestCard, dec.picks, o.d.draft, dec.undecided);
    const was = { draft: o.d.draft, files: o.d.files, tapped: dec.tapped, pointed: o.pointed, pastes: o.pastes.take() };
    o.d.setDraft("");
    dec.setTapped(NO_TAPS);
    o.setPointed(null);
    o.follow();
    o.morphFrom(o.box.current);
    const after = lastEntry();
    const at = Date.now();
    setOutbox({ text, after, at, sent: false });
    try {
      // Steered in mid-turn, or the turn stopped first; else as it always goes.
      const went = how === "steer" || how === "interrupt" ? (await typeNow(agent, text, how), "sent" as const) : await enqueue(agent, text, { turnEndedAt, by: "reader" });
      dec.setQueued({ entry: latest, picks: dec.picks, text, how: went });
      if (answers) recordResolved({ id: agent.id, name: agent.name, card: dec.latestCard, earlier: dec.undecided, prompt: null }, answers);
      // A queued one shows in the queue instead, a command on the working line.
      if (went === "queued" || commandOf(text) !== null) putBack();
      else setOutbox({ text, after, at, sent: true });
      if (went === "queued") flash(`Queued for ${agent.name}: sent when its ${limitHeld(agent.id) ? "usage limit resets" : "turn ends"}`);
      else if (how === "steer") flash(`Steered ${agent.name}: it reads it at its next step`);
      justSent.set(agent.id, agent.status_changed_at);
      sending.current = false;
      // Once it's gone, not before: a send that fails puts your reply back
      // here. And only from here: you may have opened another thread since.
      const sel = getState().selectedSession;
      if (thenNext && sel && "Agent" in sel && sel.Agent === agent.id) goNext();
    } catch {
      sending.current = false;
      putBack();
      // It didn't go: put back what you wrote and picked, before anything typed since.
      const since = draftFor(agent.id);
      o.d.setDraft(was.draft && since.trim() ? `${was.draft}\n${since}` : was.draft || since, [...new Set([...was.files, ...filesFor(agent.id)])]);
      dec.setTapped(was.tapped);
      o.setPointed(was.pointed);
      o.pastes.put(was.pastes);
      flash(`Couldn't send to ${agent.name}. Your reply is still in the box.`, 6000);
    }
  };
  // A prompt queued before the turn ended would otherwise wait out the agents,
  // or, on a thread that's done, whatever held it back.
  // Mid-turn it's steered in, or the turn is stopped first (steer.ts).
  const sendNow = async (q: Queued, how: CardHow = "send") => {
    o.follow();
    const after = lastEntry();
    const at = Date.now();
    setOutbox({ text: q.text, after, at, sent: false });
    dec.setQueued((was) => (was.text === q.text ? { ...was, how: "sent" } : was));
    try {
      await sendQueued(agent, q.id, turnEndedAt, how);
      setOutbox({ text: q.text, after, at, sent: true });
    } catch {
      setOutbox(null);
      dec.setQueued((was) => (was.text === q.text ? { ...was, how: "queued" } : was));
      flash(`Couldn't send to ${agent.name}. It's still queued.`, 6000);
    }
  };
  // The whole queue as one message, in its order.
  const sendAll = async (how: CardHow) => {
    const items = o.queue ?? [];
    if (!items.length || sending.current) return;
    const text = sendAllText(items);
    sending.current = true;
    items.forEach((q) => unqueue(agent.id, q.id));
    o.follow();
    const after = lastEntry();
    const at = Date.now();
    setOutbox({ text, after, at, sent: false });
    try {
      const went = how === "send" ? await enqueue(agent, text, { turnEndedAt, by: "reader" }) : (await typeNow(agent, text, how), "sent");
      setOutbox(went === "queued" ? null : { text, after, at, sent: true });
    } catch {
      setOutbox(null);
      // Back as they were, in front of anything queued since.
      setQueue(agent.id, [...items, ...(getState().queue[agent.id] ?? [])]);
      flash(`Couldn't send to ${agent.name}. They're still queued.`, 6000);
    } finally {
      sending.current = false;
    }
  };
  return { outbox, landedN, nextUp, goNext, send, sendNow, sendAll };
}
