// Sending from the Read view: your reply goes (or waits in the queue behind
// the turn), shows in the thread as it's on its way, and comes back to the
// box if it couldn't go. Send & next then opens the next thread waiting on
// you.
import { useMemo, useRef, useState, type RefObject } from "react";
import { flash, setState } from "../../nebula/store";
import { enqueue, sendQueued, type Queued } from "../../nebula/queue";
import { commandOf } from "../../nebula/command";
import { useWaiting } from "../../nebula/decisions";
import type { Entry } from "../../nebula/transcript";
import type { Agent } from "../../nebula/types";
import type { Draft, Pointed } from "./Composer";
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

export interface Outbox {
  text: string;
  /** The last entry when it went: your copy lands after it. */
  after: number;
  at: number;
  sent: boolean;
}

export function useSend(o: {
  agent: Agent;
  entries: Entry[];
  turnEndedAt: number | null;
  waiting: boolean;
  outgoing: string;
  d: Draft;
  dec: ReturnType<typeof useDecisions>;
  pointed: Pointed | null;
  setPointed: (p: Pointed | null) => void;
  box: RefObject<HTMLTextAreaElement | null>;
  /** Follows the end again: what you send goes there. */
  follow: () => void;
  /** Your message leaves the box as a shape (useGlide). */
  morphFrom: (box: Element | null) => void;
  showReply: (n: number) => void;
}) {
  const { agent, entries, turnEndedAt, dec } = o;
  // A reply on its way, shown in the thread until the agent's copy lands.
  const [outbox, setOutbox] = useState<Outbox | null>(null);
  // The thread's own copy of a reply you sent takes the Sending bubble's
  // place, which already rose in, so it doesn't rise a second time.
  const landedN = outbox ? entries.find((e) => e.kind === "you" && e.n > outbox.after)?.n : undefined;
  // The next thread waiting on you, as Decisions lists them: Send & next
  // answers this one and opens that, so a round of answers needs no hunting.
  // Taken in the list's order from where this thread is, so skipping goes on
  // down the list rather than back and forth between the top two.
  const waitingNow = useWaiting();
  const nextUp = useMemo(() => {
    const order = (waitingNow ?? []).filter((w) => !w.agent.archived && justSent.get(w.agent.id) !== w.agent.status_changed_at);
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
  const send = async (thenNext = false) => {
    const text = o.outgoing;
    if (sending.current) return;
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
    sending.current = true;
    const was = { draft: o.d.draft, tapped: dec.tapped, pointed: o.pointed };
    o.d.setDraft("");
    dec.setTapped(NO_TAPS);
    o.setPointed(null);
    o.follow();
    o.morphFrom(o.box.current);
    const after = lastEntry();
    const at = Date.now();
    setOutbox({ text, after, at, sent: false });
    try {
      const how = await enqueue(agent, text, { turnEndedAt, by: "reader" });
      dec.setQueued({ entry: latest, picks: dec.picks, text, how });
      // A queued one shows in the queue instead, a command on the working line.
      setOutbox(how === "queued" || commandOf(text) !== null ? null : { text, after, at, sent: true });
      if (how === "queued") flash(`Queued for ${agent.name}: sent when its turn ends`);
      justSent.set(agent.id, agent.status_changed_at);
      sending.current = false;
      // Once it's gone, not before: a send that fails puts your reply back here.
      if (thenNext) goNext();
    } catch {
      sending.current = false;
      setOutbox(null);
      // It didn't go: put back what you wrote and picked.
      o.d.setDraft(was.draft);
      dec.setTapped(was.tapped);
      o.setPointed(was.pointed);
      flash(`Couldn't send to ${agent.name}. Your reply is still in the box.`, 6000);
    }
  };
  // A prompt queued before the turn ended would otherwise wait out the agents,
  // or, on a thread that's done, whatever held it back.
  const sendNow = async (q: Queued) => {
    o.follow();
    const after = lastEntry();
    const at = Date.now();
    setOutbox({ text: q.text, after, at, sent: false });
    dec.setQueued((was) => (was.text === q.text ? { ...was, how: "sent" } : was));
    try {
      await sendQueued(agent, q.id, turnEndedAt);
      setOutbox({ text: q.text, after, at, sent: true });
    } catch {
      setOutbox(null);
      dec.setQueued((was) => (was.text === q.text ? { ...was, how: "queued" } : was));
      flash(`Couldn't send to ${agent.name}. It's still queued.`, 6000);
    }
  };
  return { outbox, landedN, nextUp, goNext, send, sendNow };
}
