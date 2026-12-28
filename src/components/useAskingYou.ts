// What asks you something, for the Inbox and the number on its icon: the
// prompts and questions Decisions lists (decisions.ts), so the two agree,
// without what you put off with Later.
import { useMemo } from "react";
import { useWaitingNow } from "../nebula/laterStore";
import { useAppState, waitingAgents } from "../nebula/store";
import type { Agent } from "../nebula/types";
import type { Waiting } from "../nebula/waiting";
import { useLeadsAsking, type LeadAsking } from "./LeadAsksRow";

export interface AskingYou {
  /** Threads at a prompt, or whose last reply left a question open. */
  threads: Agent[];
  /** What each asks, by thread; none for a prompt Decisions hasn't read. */
  asks: ReadonlyMap<string, Waiting>;
  leads: LeadAsking[];
  /** How many cards Decisions has now. */
  cards: number;
  off: Waiting[];
}

export function useAskingYou(): AskingYou {
  const state = useAppState();
  const { now, off } = useWaitingNow();
  const asking = useLeadsAsking();
  const offKey = off.map((w) => w.agent.id).join(" ");
  return useMemo(() => {
    const away = new Set(off.map((w) => w.agent.id));
    const asks = new Map((now ?? []).filter((w) => !w.lead).map((w) => [w.agent.id, w]));
    // A question goes as soon as its thread works again, not at the next read.
    const asked = [...asks.keys()].flatMap((id) => {
      const a = state.agents[id];
      return a && !a.archived && a.status === "finished" ? [a] : [];
    });
    return {
      threads: [...waitingAgents(state).filter((a) => !away.has(a.id)), ...asked],
      asks,
      leads: asking.filter((l) => !away.has(l.lead.agentId)),
      cards: now?.length ?? 0,
      off,
    };
    // `off` is a new list each draw; its threads say when it changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, now?.map((w) => `${w.agent.id}:${w.n}:${w.prompt}`).join(" "), offKey, asking]);
}
