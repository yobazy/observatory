// Telling the assistant what this Mac has (S158): its serve sees only its own
// machine, so this app sends it the Mac's projects, threads and what its
// leads ask, as the phone does while it's open (mobile/src/nebula/assistant.ts,
// the same words), for its context file. When they change, at most once a
// minute, after a reconnect and every ten minutes (tellAssistant.ts).
import { useEffect, useMemo, useRef } from "react";
import { useLeadsAsking } from "../components/LeadAsksRow";
import { askedOf, contextMachines, leadAsksOf, type LeadAsks } from "./assistant.ts";
import { assistantNow } from "./assistantHere";
import { isPreview } from "./client";
import { useWaiting } from "./decisions";
import { useLimitedThreads } from "./healthLoad";
import { invokeOn } from "./hubs";
import { localDay } from "./ideaList";
import { useLeads } from "./leadCalls";
import { useDeskRecords, waitingOnYou } from "./leadDeskStore";
import { threadKey } from "./projectThreads.ts";
import { leadThreads, useAppState } from "./store";
import { tasksAcross, upNext } from "./taskStates.ts";
import { keepTelling, lostTouch, nothingTold } from "./tellAssistant.ts";

/** This machine among hosts; the assistant's own is never it here. */
const HERE = "here";

export function useTellAssistant() {
  const s = useAppState();
  const { agents, worktrees, projects, machineOf, prefs, loaded, queue } = s;
  const machine = assistantNow(s)?.machine ?? null;
  const waiting = useWaiting();
  const limited = useLimitedThreads();
  const leads = useLeads();
  const asking = useLeadsAsking();
  const desks = useDeskRecords();
  const sent = useRef(nothingTold());

  const note = useMemo(() => {
    // Until Decisions has been read, what waits on you would be told as done.
    if (!machine || !loaded || !waiting || isPreview()) return null;
    const mine = <T,>(rows: Record<string, T>) => Object.fromEntries(Object.entries(rows).filter(([id]) => !machineOf[id]));
    const world = { agents: mine(agents), worktrees: mine(worktrees), projects: mine(projects) };
    const name = prefs.machineName?.trim() || "Mac";
    const now = Date.now();
    const tasks = tasksAcross({
      machines: [{ hostId: HERE, name, world }],
      decisions: waiting.map((w) => threadKey(HERE, w.agent.id)),
      limited: new Set(limited.map((id) => threadKey(HERE, id))),
      hide: new Set([...leadThreads({ prefs, agents, worktrees, projects, machineOf })].map((id) => threadKey(HERE, id))),
      now,
    });
    const best = upNext([{ hostId: HERE, name, world, ideas: prefs.ideas, projectReach: prefs.projectReach }], localDay(new Date(now)), 1)[0];
    const top = best ? { text: best.idea.text, project: best.project?.name ?? null, score: best.score.score } : null;
    const asks = new Map(waiting.map((w) => [threadKey(HERE, w.agent.id), askedOf(w)]));
    // A lead waits on you too, on a prompt in its terminal or on its desk.
    const open = leads.flatMap((l): LeadAsks[] => {
      const a = agents[l.agentId];
      const at = a && { hostId: HERE, projectId: worktrees[a.worktree_id]?.project_id, top: l.projectId === null };
      if (!at?.projectId || machineOf[l.agentId]) return [];
      const row = asking.find((r) => r.lead.agentId === l.agentId);
      // The Inbox leaves the top lead's to its own chat.
      const its = at.top && desks[a.id] ? waitingOnYou(desks[a.id], !!queue[a.id]?.length).open : [];
      const asks = row?.asks ?? leadAsksOf(its);
      if (a.status === "needs_feedback") return [{ ...at, since: a.status_changed_at, asks }];
      return asks ? [{ ...at, since: row?.at ?? its[0].askedAt * 1000, asks }] : [];
    });
    return contextMachines([{ hostId: HERE, name, world }], tasks, machine, now, asks, open).map((m) => ({ ...m, seenAt: 0, top }));
  }, [machine, loaded, waiting, limited, agents, worktrees, projects, machineOf, prefs, leads, asking, desks, queue]);

  useEffect(() => {
    if (!machine) return lostTouch(sent.current);
    if (!note) return;
    return keepTelling(sent.current, JSON.stringify([machine, note]), (at) => invokeOn(machine, "assistant_note_machines", { machines: note.map((m) => ({ ...m, seenAt: at })) }));
  }, [machine, note]);
}
