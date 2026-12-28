// The top of a lead's page, its chat or its desk: its face, name and state,
// and one menu for the rest; and the prompt its terminal is stopped on, to
// answer in place.
import { modelWord } from "../nebula/inspectorThread";
import { useMemo, useState } from "react";
import { costBySession, dollars } from "../nebula/budgetHold";
import { useCards } from "../nebula/cards";
import { openLeadChat, openLeadTerminal, useLeads } from "../nebula/leadCalls";
import { leadsUnder, type LeadEntry } from "../nebula/leadChat";
import { LEVELS, levelOf } from "../nebula/leadLevel";
import { levelFlash, setLeadLevel } from "../nebula/leadRunner";
import { sinceToday } from "../nebula/projectChat";
import { reducedMotion } from "../nebula/reducedMotion";
import { answer, type Choice, type Question } from "../nebula/screen";
import { isActive, toggleActive } from "../nebula/organize";
import { flash, getState, openSettings, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { sessionKey } from "../nebula/usageData";
import { LeadAvatar, type AvatarStatus } from "./LeadAvatar";
import { openLeadSettings } from "./LeadDialog";
import { ContextMenu, type MenuItem } from "./Menu";
import { useBlink } from "./useBlink";

/** Its name and state. The rest is behind one menu: its terminal and what it
 *  runs on, its level and who carries that out, its settings, and the
 *  project's leads on other machines. */
export function LeadHead({ lead, agent, status, state, hand }: { lead: LeadEntry; agent: Agent; status: AvatarStatus; state: string; hand?: string }) {
  const { usage } = useAppState();
  const projectId = lead.projectId;
  const card = useCards()[projectId ?? ""]?.lead;
  const leads = useLeads();
  const costs = useMemo(() => costBySession(sinceToday(usage)), [usage]);
  const cost = agent.session_id ? (costs.get(sessionKey(agent.kind, agent.session_id)) ?? 0) : 0;
  const reduced = useMemo(reducedMotion, []);
  const frame = useBlink(!reduced);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const others = lead.listedAs ? leadsUnder(leads, lead.listedAs).filter((l) => l.agentId !== lead.agentId) : [];
  const runs = [lead.model && modelWord(lead.model), cost && `${dollars(cost)} today`].filter(Boolean).join(" · ");
  const items = (): MenuItem[] => {
    const level = card && levelOf(card);
    return [
      { label: "Open terminal", hint: runs || undefined, run: () => openLeadTerminal(agent.id) },
      { label: isActive(getState(), agent) ? "Clear active mark" : "Mark active", keys: "⇧⌘A", run: () => void toggleActive(agent) },
      ...(card && projectId && level
        ? [
            {
              label: `Level ${level}: ${LEVELS[level - 1].name}`,
              hint: hand,
              run: () => {},
              sub: LEVELS.map((l) => ({
                label: `${l.level}. ${l.name}`,
                hint: l.what,
                radio: true,
                checked: l.level === level,
                run: () => {
                  setLeadLevel(projectId, card, l.level);
                  flash(levelFlash(lead.name, l.level));
                },
              })),
            },
            { label: "Lead settings", run: () => openLeadSettings(projectId) },
          ]
        : []),
      ...(projectId === null ? [{ label: "Settings", run: () => openSettings(lead.assistant ? { tab: "Assistant", row: "assistant-home" } : { tab: "Leads", row: "top-lead" }) }] : []),
      ...(lead.found ? [{ label: "Level and settings", disabled: `on ${lead.where ?? "its machine"}`, run: () => {} }] : []),
      ...others.map((o, i) => ({ label: o.where ? `Go to the lead on ${o.where}` : "Go to the other lead", separated: i === 0, run: () => openLeadChat(o.agentId) })),
    ];
  };
  return (
    <header className="chat-head top-band" data-tauri-drag-region>
      <LeadAvatar pet={lead.pet} size={28} frame={frame} status={status} className="chat-head-pet" />
      <div className="chat-head-text" data-tauri-drag-region>
        <h1>{lead.name}</h1>
        <p className="chat-meta">
          {/* Two leads of one project are told apart by where they run. */}
          {lead.where && `${lead.where} · `}
          {/* The outer one stays, so a change in it is read out. */}
          <span role="status">
            <span key={state} className={`talk-state is-${state === "Working" ? "working" : status}`}>
              {state}
            </span>
          </span>
        </p>
      </div>
      <button
        type="button"
        className="icon-btn talk-more"
        aria-haspopup="menu"
        aria-expanded={!!menu}
        aria-label={`${lead.title}: terminal, level and settings`}
        title="Terminal, level and settings"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ x: r.right - 250, y: r.bottom + 4 });
        }}
      >
        ⋯
      </button>
      {menu && <ContextMenu items={items()} label={lead.title} {...menu} onClose={() => setMenu(null)} />}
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
