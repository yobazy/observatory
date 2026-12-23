// What the assistant asks you unprompted, shown in the pet's box as an answer
// is, and which of the kept answers are still somebody's to follow up.
import { useCallback, useEffect, useMemo, useState } from "react";
import { withoutActions } from "./leadActions";
import { useLeadReply } from "./leadCalls";
import { openIn, type Asked } from "./petAsks";
import { assistantAgent, quickTargets, topLeadAgent } from "./quickEntryBridge";
import { readCard } from "./replycard";
import { useAppState } from "./store";

const QUESTION_KEY = "observatory.cornerPet.question";
const HIDDEN_KEY = "observatory.cornerPet.hidden";
const kept = (key: string) => {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
};
const keep = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Kept while the app runs.
  }
};

export const nameOf = (a: Asked) => `${a.agentId}:${a.at}`;

/** What a thread asks you, as an answer here, until it's answered. */
export function useQuestion(agentId: string | undefined, asks: readonly Asked[]): Asked | null {
  const reply = useLeadReply(agentId ?? "");
  return useMemo(() => {
    if (!agentId) return null;
    // The newest that isn't up here already, or answered from here since.
    for (const asked of [...(reply?.questions ?? [])].reverse()) {
      const answer = withoutActions(asked.text).trim();
      if (asks.some((a) => a.agentId === agentId && (a.answer === answer || a.to === answer))) continue;
      const at = asked.at * 1000;
      const given = Object.fromEntries(readCard(answer).asks.flatMap((a) => (asked.open.includes(a.n) ? [] : [[a.n, "-"]])));
      const q: Asked = { agentId, text: "Asks you", at, after: -1, answer, answeredAt: at, seen: true, given, ...(reply && reply.at > asked.at ? { later: true } : {}) };
      if (openIn(q).length) return q;
    }
    return null;
  }, [agentId, reply, asks]);
}

/** The assistant's question as last seen, while `machine` can't be reached. */
function keptQuestion(machine: string, asks: readonly Asked[]): Asked | null {
  try {
    const q = JSON.parse(kept(QUESTION_KEY) || "null") as Asked | null;
    return q?.answer && q.machine === machine && !asks.some((a) => a.answer === q.answer || a.to === q.answer) ? q : null;
  } catch {
    return null;
  }
}

/** The assistant's open question, less one you put away; kept as it's seen,
 *  with the box shut too, for when its machine is out of reach. */
export function usePetQuestion(asks: readonly Asked[]): { question: Asked | null; hide: () => void } {
  const { machineOf } = useAppState();
  const helper = assistantAgent();
  const own = useQuestion(helper && helper.agent.id !== topLeadAgent()?.id ? helper.agent.id : undefined, asks);
  const now = own && { ...own, machine: machineOf[own.agentId] ?? null };
  const [hidden, setHidden] = useState(() => kept(HIDDEN_KEY));
  const key = now ? JSON.stringify(now) : helper ? "" : null;
  useEffect(() => {
    if (key !== null) keep(QUESTION_KEY, key);
  }, [key]);
  const away = quickTargets().away;
  const any = now ?? (away ? keptQuestion(away, asks) : null);
  const name = any ? nameOf(any) : "";
  const hide = useCallback(() => (setHidden(name), keep(HIDDEN_KEY, name)), [name]);
  return { question: any && name !== hidden ? any : null, hide };
}

/** `asks`, with those of an assistant that isn't it any more (turned off, or
 *  moved) to read only: an answer would set the old one going again. */
export function useCurrent(asks: readonly Asked[]): Asked[] {
  const { agents, prefs, hubs } = useAppState();
  const now = assistantAgent()?.agent.id;
  const away = !!quickTargets().away;
  return useMemo(
    () => asks.map((a) => (!away && agents[a.agentId] && a.agentId !== now && a.agentId !== prefs.topLead?.agentId ? { ...a, past: true, retired: openIn(a).length > 0 } : a)),
    [asks, agents, now, away, prefs.topLead?.agentId, hubs],
  );
}
