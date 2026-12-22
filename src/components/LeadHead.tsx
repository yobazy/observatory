// The top of a lead's page, its chat or its desk: its face and name, where it
// runs, what it's cost today and its level; and the prompt its terminal is
// stopped on, to answer in place.
import { modelWord } from "../nebula/inspectorThread";
import { useMemo, useState } from "react";
import { costBySession, dollars } from "../nebula/budgetHold";
import { useCards } from "../nebula/cards";
import { openLeadTerminal } from "../nebula/leadCalls";
import type { LeadEntry } from "../nebula/leadChat";
import { levelOf } from "../nebula/leadLevel";
import { levelFlash, setLeadLevel } from "../nebula/leadRunner";
import { sinceToday } from "../nebula/projectChat";
import { reducedMotion } from "../nebula/reducedMotion";
import { answer, type Choice, type Question } from "../nebula/screen";
import { flash, openSettings, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { sessionKey } from "../nebula/usageData";
import { avatarStatusLabel, LeadAvatar, type AvatarStatus } from "./LeadAvatar";
import { LevelPicker } from "./LeadCard";
import { openLeadSettings } from "./LeadDialog";
import { LeadWhere } from "./LeadWhere";
import { useBlink } from "./useBlink";

export function LeadHead({ lead, agent, status, stopped }: { lead: LeadEntry; agent: Agent; status: AvatarStatus; stopped?: boolean }) {
  const { usage } = useAppState();
  const projectId = lead.projectId;
  const card = useCards()[projectId ?? ""]?.lead;
  const costs = useMemo(() => costBySession(sinceToday(usage)), [usage]);
  const cost = agent.session_id ? (costs.get(sessionKey(agent.kind, agent.session_id)) ?? 0) : 0;
  const reduced = useMemo(reducedMotion, []);
  const frame = useBlink(!reduced);
  return (
    <header className="chat-head top-band" data-tauri-drag-region>
      <LeadAvatar pet={lead.pet} size={28} frame={frame} status={status} className="chat-head-pet" />
      <div className="chat-head-text" data-tauri-drag-region>
        <h1>
          {lead.name}
          <span className="sr-only">, {avatarStatusLabel(status).toLowerCase()}</span>
        </h1>
        <p className="chat-meta">
          {stopped && <b className="chat-stopped">Stopped · </b>}
          <LeadWhere lead={lead} />
          {lead.model ? ` · ${modelWord(lead.model)}` : ""}{cost ? ` · ${dollars(cost)} today` : ""}
          {" · "}
          <button type="button" className="link-btn chat-raw" onClick={() => openLeadTerminal(agent.id)} title="The lead's raw session, as a thread's terminal">
            Open terminal
          </button>
          {projectId === null && (
            <>
              {" · "}
              <button type="button" className="link-btn chat-raw" onClick={() => openSettings(lead.assistant ? { tab: "Assistant", row: "assistant-home" } : { tab: "Leads", row: "top-lead" })}>
                Settings
              </button>
            </>
          )}
          {card && projectId && (
            <>
              {" · "}
              <button type="button" className="link-btn chat-raw" onClick={() => openLeadSettings(projectId)} title="What the lead may do, how it talks, and its model">
                Lead settings
              </button>
            </>
          )}
        </p>
      </div>
      {card && projectId && (
        <label className="chat-acts" htmlFor={`chat-level-${projectId}`}>
          Level
          <LevelPicker
            id={`chat-level-${projectId}`}
            compact
            level={levelOf(card)}
            onPick={(level) => {
              setLeadLevel(projectId, card, level);
              flash(levelFlash(lead.name, level));
            }}
          />
        </label>
      )}
    </header>
  );
}

/** The question on the lead's screen: the prompt it waits on, or before its
 *  first turn one its hooks can't report (whether to trust a new folder).
 *  With `waits` and no question read, only its terminal can answer. */
export function LeadPrompt({ lead, agent, ask, waits }: { lead: LeadEntry; agent: Agent; ask: Question | null; waits: boolean }) {
  const [answering, setAnswering] = useState(false);
  const pick = async (q: Question, c: Choice) => {
    setAnswering(true);
    try {
      await answer(agent, q, c);
      // A choice that opens a line to type on is finished in the terminal.
      if (c.typed) openLeadTerminal(agent.id);
    } catch (err) {
      flash(err instanceof Error ? err.message : String(err));
    } finally {
      setTimeout(() => setAnswering(false), 800);
    }
  };
  if (!ask)
    return waits ? (
      <div className="chat-prompt" role="status">
        <span>{lead.title} is waiting on a prompt in its terminal.</span>
        <button type="button" className="btn chat-yes" onClick={() => openLeadTerminal(agent.id)}>
          Open terminal
        </button>
      </div>
    ) : null;
  return (
    <div className="chat-prompt is-asking" role="group" aria-label={`Answer ${lead.title}`}>
      <span>
        {lead.title} is waiting on this in its terminal{agent.status === "needs_feedback" ? "" : " before it starts"}:
      </span>
      {ask.detail && <pre className="qa-detail">{ask.detail.join("\n")}</pre>}
      {ask.prompt && <p className="qa-prompt">{ask.prompt}</p>}
      <div className="qa-choices">
        {ask.choices.map((c) => (
          <button key={c.key} type="button" className={`qa-choice${c.selected ? " is-current" : ""}`} disabled={answering} onClick={() => void pick(ask, c)}>
            {c.label}
          </button>
        ))}
      </div>
      <button type="button" className="link-btn" onClick={() => openLeadTerminal(agent.id)}>
        Open terminal
      </button>
    </div>
  );
}
