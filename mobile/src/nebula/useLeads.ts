// The leads as the app sees them (S77): which threads are leads (leads.ts),
// and for each one's chat row its latest reply and whether it's calling you,
// read from its transcript once per change of its status, as the desktop's
// pets read theirs (leadCalls.ts).
import { useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import { callState, lastReply, QUIET, type Call, type LeadEntry, type LeadReply } from "@shared/nebula/leadChat";
import { chatItems } from "@shared/nebula/projectChat";
import { useApp } from "./store";
import { findLeads } from "./leads";
import { leadFeed } from "./leadFeed";
import { readTranscript } from "./client";
import { useSeen } from "./leadSeen";
import { answeredHere, useAnsweredHere } from "./leadAsks";

export function useLeads(): LeadEntry[] {
  const agents = useApp((s) => s.world.agents);
  const worktrees = useApp((s) => s.world.worktrees);
  const projects = useApp((s) => s.world.projects);
  const roster = useApp((s) => s.prefs.leadRoster);
  const top = useApp((s) => s.prefs.topLead);
  return useMemo(() => findLeads({ agents, worktrees, projects }, { roster, top }), [agents, worktrees, projects, roster, top]);
}

/** The lead whose thread `agentId` is, or null for any other thread. */
export function useLeadOf(agentId: string | undefined): LeadEntry | null {
  const leads = useLeads();
  return useMemo(() => leads.find((l) => l.agentId === agentId) ?? null, [leads, agentId]);
}

export interface LeadRow {
  reply: LeadReply | null;
  call: Call;
  /** Stuck on a prompt in its terminal: only that (or its chat's buttons) answers it. */
  prompt: boolean;
}

/** Each lead's latest reply, its open asks and its call, for its chat row. */
export function useLeadRows(leads: readonly LeadEntry[]): Record<string, LeadRow> {
  const agents = useApp((s) => s.world.agents);
  const up = useApp((s) => s.socket === "up");
  const seen = useSeen();
  useAnsweredHere();
  // One read per lead per status change.
  const keys = leads.map((l) => {
    const a = agents[l.agentId];
    return `${l.agentId}:${a?.session_id}:${a?.status_changed_at}`;
  });
  const [read, setRead] = useState<Record<string, { key: string; reply: LeadReply | null; asks: number }>>({});
  useEffect(() => {
    if (!up || AppState.currentState !== "active") return;
    let live = true;
    void (async () => {
      for (const [i, l] of leads.entries()) {
        const a = agents[l.agentId];
        if (!a || read[l.agentId]?.key === keys[i]) continue;
        const t = await readTranscript(a, null).catch(() => null);
        if (!live) return;
        const entries = t?.entries ?? [];
        const reply = lastReply(entries);
        const items = reply
          ? chatItems(entries, { leadId: l.agentId, ...leadFeed({ leadId: l.agentId, entries, agents, acts: l.acts, answeredHere: answeredHere() }) })
          : [];
        const asks = items.filter((it) => it.kind === "ask" && !it.done && it.n === reply?.n).length;
        setRead((r) => ({ ...r, [l.agentId]: { key: keys[i], reply, asks } }));
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys.join(","), up]);
  return useMemo(() => {
    const out: Record<string, LeadRow> = {};
    for (const l of leads) {
      const a = agents[l.agentId];
      const r = read[l.agentId];
      out[l.agentId] = {
        reply: r?.reply ?? null,
        call: r ? callState({ reply: r.reply, unseen: !!a?.unseen, seen: seen[l.agentId] ?? null, asks: r.asks }) : QUIET,
        prompt: a?.status === "needs_feedback",
      };
    }
    return out;
  }, [leads, agents, read, seen]);
}
