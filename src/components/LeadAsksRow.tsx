// A lead with questions for you, in the Inbox (S149): one row per lead, with
// its questions by name, opening its desk. The leads Decisions lists
// (decisions.ts), and one that only asks to merge or archive (S28), which is
// answered on its desk alone and isn't counted there.
import { useMemo } from "react";
import { leadAsksOf } from "../nebula/assistant";
import { useWaiting } from "../nebula/decisions";
import { useLeads } from "../nebula/leadCalls";
import type { LeadEntry } from "../nebula/leadChat";
import { useDeskRecords, waitingOnYou } from "../nebula/leadDeskStore";
import { openAsks } from "../nebula/leadOpenAsks";
import { useLeadActs } from "../nebula/leadActions";
import { relativeTime } from "../nebula/status";
import { useAppState } from "../nebula/store";
import { since } from "../nebula/waiting";
import { LeadAvatar } from "./LeadAvatar";
import { leadClick } from "./leadClick";
import { deskItems } from "./DeskQuestions";

export interface LeadAsking {
  lead: LeadEntry;
  names: string[];
  /** The questions themselves in one line, for the assistant. */
  asks: string;
  /** The oldest one's time (ms). */
  at: number;
  /** Decisions lists it too. */
  listed: boolean;
}

/** Every project lead with something open on its desk, or at a prompt. */
export function useLeadsAsking(): LeadAsking[] {
  const leads = useLeads();
  const waiting = useWaiting();
  const desks = useDeskRecords();
  const acts = useLeadActs();
  const state = useAppState();
  return useMemo(
    () =>
      leads.flatMap((lead) => {
        if (lead.projectId === null) return [];
        const w = waiting?.find((x) => x.lead && x.agent.id === lead.agentId);
        const own = lead.acts ? openAsks(lead.agentId, lead.projectId, state, acts) : [];
        if (!w && !own.length) return [];
        const record = desks[lead.agentId];
        const items = deskItems(w && record ? waitingOnYou(record, !!state.queue[lead.agentId]?.length).open : [], own, state.agents);
        const names = [...(w?.prompt ? ["A prompt in its terminal"] : []), ...items.map((i) => i.name)];
        return [{ lead, names, asks: leadAsksOf(items.map((i) => i.q)), at: w?.prompt || !items.length ? (w ? since(w) : 0) : items[0].askedAt * 1000, listed: !!w }];
      }).sort((a, b) => b.at - a.at),
    [leads, waiting, desks, acts, state],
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
            <button type="button" className="feed-row" onClick={(e) => leadClick(e, lead.agentId)} title={`Open ${lead.title}'s desk`}>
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
    <button type="button" className="side-row" onClick={(e) => leadClick(e, lead.agentId)} title={`Open ${lead.title}'s desk`}>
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
