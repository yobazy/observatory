// The leads as the app sees them (S77): which threads are leads (leads.ts),
// and for each one's chat row its latest reply and whether it's calling you,
// read from its transcript once per change of its status, as the desktop's
// pets read theirs (leadCalls.ts). Each machine has its own leads (S75).
import { useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { callState, lastReply, QUIET, type Call, type LeadEntry, type LeadReply } from "@shared/nebula/leadChat";
import { chatItems } from "@shared/nebula/projectChat";
import { liveOf, useApp, type AppState as Store } from "./store";
import { keep, keepValues } from "@/lib/same";
import { findLeads } from "./leads";
import { leadFeed } from "./leadFeed";
import { conn } from "./client";
import { seenKey, useSeen } from "./leadSeen";
import { answeredHere, useAnsweredHere } from "./leadAsks";

/** One machine's leads. */
export function useLeads(hostId: string): LeadEntry[] {
  const agents = useApp((s) => liveOf(s, hostId).world.agents);
  const worktrees = useApp((s) => liveOf(s, hostId).world.worktrees);
  const projects = useApp((s) => liveOf(s, hostId).world.projects);
  const roster = useApp((s) => liveOf(s, hostId).prefs.leadRoster);
  const top = useApp((s) => liveOf(s, hostId).prefs.topLead);
  const last = useRef<LeadEntry[] | undefined>(undefined);
  return useMemo(() => (last.current = keep(last.current, findLeads({ agents, worktrees, projects }, { roster, top }))), [agents, worktrees, projects, roster, top]);
}

/** The lead whose thread `agentId` is, or null for any other thread. */
export function useLeadOf(hostId: string, agentId: string | undefined): LeadEntry | null {
  const leads = useLeads(hostId);
  return useMemo(() => leads.find((l) => l.agentId === agentId) ?? null, [leads, agentId]);
}

export interface LeadRow {
  reply: LeadReply | null;
  call: Call;
  /** Stuck on a prompt in its terminal: only that (or its chat's buttons) answers it. */
  prompt: boolean;
}

/** Each lead's latest reply, its open asks and its call, for its chat row. */
export function useLeadRows(hostId: string, leads: readonly LeadEntry[]): Record<string, LeadRow> {
  const agents = useApp((s) => liveOf(s, hostId).world.agents);
  const up = useApp((s) => liveOf(s, hostId).socket === "up");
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
        const t = await conn(hostId).readTranscript(a, null).catch(() => null);
        if (!live) return;
        const entries = t?.entries ?? [];
        const reply = lastReply(entries);
        const items = reply
          ? chatItems(entries, { leadId: l.agentId, ...leadFeed({ leadId: l.agentId, entries, agents, acts: l.acts, answeredHere: answeredHere(hostId) }) })
          : [];
        const asks = items.filter((it) => it.kind === "ask" && !it.done && it.n === reply?.n).length;
        setRead((r) => ({ ...r, [l.agentId]: { key: keys[i], reply, asks } }));
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, keys.join(","), up]);
  return useMemo(() => {
    const out: Record<string, LeadRow> = {};
    for (const l of leads) {
      const a = agents[l.agentId];
      const r = read[l.agentId];
      out[l.agentId] = {
        reply: r?.reply ?? null,
        call: r ? callState({ reply: r.reply, unseen: !!a?.unseen, seen: seen[seenKey(hostId, l.agentId)] ?? null, asks: r.asks }) : QUIET,
        prompt: a?.status === "needs_feedback",
      };
    }
    return out;
  }, [hostId, leads, agents, read, seen]);
}

/** Every machine's leads, by host id (Home and Projects list them all). */
export function useLeadsAcross(): Record<string, LeadEntry[]> {
  return useApp(leadsAcross);
}

/** Each machine's leads as last found, by the machine's own state. */
let found: { live: Store["live"]; leads: Record<string, LeadEntry[]> } = { live: {}, leads: {} };
/** The same record, and the same list per machine, until a lead changes. */
function leadsAcross(s: Store): Record<string, LeadEntry[]> {
  if (found.live === s.live) return found.leads;
  const now = Object.fromEntries(
    Object.entries(s.live).map(([id, l]) => {
      const was = found.live[id];
      const still = was && was.world === l.world && was.prefs === l.prefs && found.leads[id];
      return [id, still || findLeads(l.world, { roster: l.prefs.leadRoster, top: l.prefs.topLead })];
    }),
  );
  found = { live: s.live, leads: keepValues(found.leads, now) as Record<string, LeadEntry[]> };
  return found.leads;
}

/** The leads' threads as `hostId/agentId`: their projects' chats, kept out
 *  of the thread lists, as on the desktop. */
export const leadKeys = (byHost: Record<string, LeadEntry[]>): ReadonlySet<string> =>
  new Set(Object.entries(byHost).flatMap(([id, ls]) => ls.map((l) => `${id}/${l.agentId}`)));
