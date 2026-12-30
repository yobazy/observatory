// What stays in front as you go between a workspace's threads: the piece that
// was up, and the thread it's from. In memory only, like the conversation it
// points into, so coming back to a workspace finds it as you left it.
import { useEffect } from "react";
import { collectWork, matchesWork, type Work } from "../nebula/fluidWork";
import { replayPlans } from "../nebula/readerTodos";
import { useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import type { Feed } from "./FluidStage";
import { useTranscript } from "./reader/useTranscript";

export interface Held {
  work: Work;
  /** The thread it's from, its conversation, and how that reads its links. */
  owner: string;
  uid: string;
  where: Feed["where"];
  /** What React knows it by, so it isn't made again as threads change. */
  key: string;
}

export const uidOf = (a: Agent) => a.id + ":" + a.session_id;
/** Which of its thread's work it is. */
export const idIn = (h: Held) => h.key.slice(h.uid.length + 1);
/** The workspace's own, the same from each of its threads. */
export const shared = (w: Work) => w.kind === "notes" || w.kind === "workspace";

const left = new Map<string, Held>();
export const leave = (scope: string, held: Held | null) => void (held ? left.set(scope, held) : left.delete(scope));
/** What was in front here last, if it's another thread's. */
export function leftIn(scope: string, uid: string) {
  const held = left.get(scope);
  return held && held.uid !== uid && !shared(held.work) ? held : undefined;
}

/** A plan or a list from a thread you've left keeps up with that thread. */
export function HeldUpdates({ held, update }: { held: Held; update: (work: Work) => void }) {
  const owner = useAppState().agents[held.owner];
  const tracks = held.work.kind === "plan" || held.work.part?.block.kind === "checklist";
  return owner && !owner.archived && uidOf(owner) === held.uid && tracks ? <Follow agent={owner} held={held} update={update} /> : null;
}

function Follow({ agent, held, update }: { agent: Agent; held: Held; update: (work: Work) => void }) {
  const entries = useTranscript(agent)?.entries;
  useEffect(() => {
    if (!entries) return;
    const now = collectWork(entries, replayPlans(entries), new Map(), held.work.source ? [held.work.source.n] : []).find((w) => matchesWork(w, held.work.id));
    // Its id moves on with a newer list, which knows the ones it replaces.
    if (now && words(now) !== words(held.work)) update(now);
  }, [entries, held.work]);
  return null;
}
const words = (w: Work) => JSON.stringify([w.id, w.tasks, w.part?.block]);
