// A lead with questions for you, in the Inbox (S149): one row per lead, with
// its questions by name, opening its desk. The same list its desk and its
// badge count from (leadCalls.ts).
import { useMemo } from "react";
import { leadAsksOf } from "../nebula/assistant";
import { openLeadChat, useLeadCalls, useLeads } from "../nebula/leadCalls";
import type { LeadEntry } from "../nebula/leadChat";
import { useDeskRecords, waitingOnYou } from "../nebula/leadDeskStore";
import { openAsks } from "../nebula/leadOpenAsks";
import { useLeadActs } from "../nebula/leadActions";
import { relativeTime } from "../nebula/status";
import { useAppState } from "../nebula/store";
import { LeadAvatar } from "./LeadAvatar";
import { deskItems } from "./DeskQuestions";

export interface LeadAsking {
  lead: LeadEntry;
  names: string[];
  /** The questions themselves in one line, for the assistant. */
  asks: string;
  /** The oldest one's time (ms). */
  at: number;
}

/** Every project lead with something open on its desk. */
export function useLeadsAsking(): LeadAsking[] {
  const leads = useLeads();
  const calls = useLeadCalls(leads);
  const desks = useDeskRecords();
  const acts = useLeadActs();
  const state = useAppState();
  return useMemo(
    () =>
      leads.flatMap((lead) => {
        const record = desks[lead.agentId];
        if (lead.projectId === null || calls[lead.agentId]?.why !== "ask") return [];
        const open = record ? waitingOnYou(record, !!state.queue[lead.agentId]?.length).open : [];
        const items = deskItems(open, lead.acts ? openAsks(lead.agentId, lead.projectId, state, acts) : [], state.agents);
        return items.length ? [{ lead, names: items.map((i) => i.name), asks: leadAsksOf(items.map((i) => i.q)), at: items[0].askedAt * 1000 }] : [];
      }).sort((a, b) => b.at - a.at),
    [leads, calls, desks, acts, state],
  );
}

export function LeadAsks({ rows, now }: { rows: LeadAsking[]; now: number }) {
  if (!rows.length) return null;
  return (
    <section className="feed-group is-waiting" aria-label="Leads asking you">
      <h3 className="feed-day">
        Leads asking you
        <span className="feed-day-count">{rows.length}</span>
      </h3>
      <ul className="feed-list">
        {rows.map(({ lead, names, at }) => (
          <li key={lead.agentId} className="feed-item has-edge is-waiting">
            <button type="button" className="feed-row" onClick={() => openLeadChat(lead.agentId)} title={`Open ${lead.title}'s desk`}>
              <LeadAvatar pet={lead.pet} size={22} />
              <span className="feed-main">
                <span className="feed-top">
                  <span className="feed-name">{lead.title}</span>
                  <span className="feed-age">{at ? relativeTime(at, now) : ""}</span>
                </span>
                <span className="feed-sub">
                  <span className="feed-text">{names.join(", ")}</span>
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The same in a list of threads (Home): the lead, and what it asks by name. */
export function LeadAskRow({ row: { lead, names, at } }: { row: LeadAsking }) {
  return (
    <button type="button" className="side-row" onClick={() => openLeadChat(lead.agentId)} title={`Open ${lead.title}'s desk`}>
      <span className="side-row-name">{lead.title}</span>
      <span className="side-row-age">{at ? relativeTime(at) : ""}</span>
      <span className="side-row-sub">
        <LeadAvatar pet={lead.pet} size={14} />
        <span className="state-word is-needs">Needs you</span>
        <span className="row-detail-separator" aria-hidden>
          ·
        </span>
        <span className="side-row-text">{names.join(", ")}</span>
      </span>
    </button>
  );
}
