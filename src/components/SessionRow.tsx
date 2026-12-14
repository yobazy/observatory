// A thread's row in the task list, in two calm lines: its plate, name, marks
// and age, then its status shape, its agent when it isn't the usual one, and
// its latest line (or branch). In the river sidebar (`compact`) it's one line,
// its status a mark on the plate, and the second line, smaller, only while
// the thread works, waits on you, went wrong or has a turn you haven't read.
// Hovering it, or reaching it from the keyboard, turns the plate into the one
// thing the status asks of you (DotAction).
import { createContext, useContext } from "react";
import { flash, setState, useAppState } from "../nebula/store";
import { send } from "../nebula/client";
import { setPaneMode } from "../nebula/pane";
import { dotAction } from "../nebula/statusShape";
import { harnessLabel, relativeTime, statusLabel, statusLine, statusReason, usualHarness } from "../nebula/status";
import { rowDetail } from "../nebula/rowLine";
import { useLeadActs } from "../nebula/leadActions";
import { reportText } from "../nebula/workerReport";
import { sameSession, type Agent } from "../nebula/types";
import { cyclePriority, isActive, isAutoFollowUp, isFollowUp, isPinned, toggleActive, toggleFlag } from "../nebula/organize";
import { useVerdict } from "../nebula/verdicts";
import { warmth } from "../nebula/warmth";
import { AgentServerMark } from "./Run";
import { RowMeter } from "./HealthParts";
import { FlagGlyph, PinGlyph, PriorityMark, ThreadMarks, useTaskColorStyle } from "./Organize";
import { ThreadPlate } from "./Plate";
import { AgentDot } from "./StatusDot";
import { MachineTag } from "./MachineTag";
import { ToneMark } from "./Marks";
import { useStackedOn } from "../nebula/stacks";
import type { useRowMenu } from "./RowMenu";
import { selectAgent } from "./Sidebar";

/** Tasks picked with ⇧-click (a range) or ⌘-click (one at a time), to act
 *  on together. `click` handles a modified click and says if it did. */
export type Picks = { ids: Set<string>; click: (e: React.MouseEvent, id: string) => boolean };
export const PicksContext = createContext<Picks | null>(null);

export type OpenMenu = ReturnType<typeof useRowMenu>["openFor"];

export function AgentRow({
  agent,
  compact,
  onMenu,
  onKeyDown,
}: {
  agent: Agent;
  compact?: boolean;
  onMenu: OpenMenu;
  onKeyDown?: (e: React.KeyboardEvent) => void;
}) {
  const state = useAppState();
  const selected = sameSession(state.selectedSession, { Agent: agent.id });
  // A lead-started task's DONE report, once it has one (workerReport.ts).
  const report = useLeadActs().tasks.find((t) => t.agentId === agent.id)?.report;
  const detail = rowDetail(agent, statusLine(agent), report ? reportText(report) : null, state.worktrees[agent.worktree_id]?.branch);
  const stackedOn = useStackedOn(agent.worktree_id);
  const pinned = !agent.archived && isPinned(state, agent);
  // Your flag; the app's own, on a turn that ended unseen, would be on most
  // rows and say nothing a row can tell apart (the Inbox lists those).
  const flagged = isFollowUp(state, agent.id) && !isAutoFollowUp(state, agent.id);
  const active = isActive(state, agent);
  const priority = agent.archived ? undefined : state.prefs.taskPriorities?.[agent.id];
  const colorStyle = useTaskColorStyle(agent);
  const picks = useContext(PicksContext);
  const isPicked = picks?.ids.has(agent.id) ?? false;
  const safe = useVerdict(agent)?.tone === "done";
  const warm = agent.archived ? 0 : warmth(agent.status, agent.status_changed_at, Date.now());
  const harness = harnessLabel(agent);
  const odd = harness !== usualHarness(state.agents);
  // One line in the sidebar, unless its latest line is worth reading now.
  const lively = agent.status === "running" || agent.status === "needs_feedback" || agent.status === "terminated" || agent.unseen;
  const oneLine = !!compact && !lively && statusReason(agent) !== "error";
  return (
    <>
      <button
        className={`row row-${agent.status}${compact ? " is-compact" : ""}${oneLine ? " is-one-line" : ""}${warm ? ` warm-${warm}` : ""}${selected ? " is-selected" : ""}${isPicked ? " is-picked" : ""}${agent.unseen ? " is-unseen" : ""}${active ? " is-active" : ""}${colorStyle ? " has-color" : ""}`}
        data-agent={agent.id}
        style={colorStyle}
        onClick={(e) => picks?.click(e, agent.id) || setState({ selectedSession: { Agent: agent.id } })}
        onContextMenu={(e) => onMenu(e, { Agent: agent })}
        aria-pressed={picks?.ids.size ? isPicked : undefined}
        onKeyDown={(e) => {
          // F flags the task to come back to, or clears the flag; A marks it
          // active (still working on it); P steps its priority.
          const bare = e.target === e.currentTarget && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey;
          if (bare && e.key === "f") {
            e.preventDefault();
            void toggleFlag(agent);
          } else if (bare && e.key === "a" && !agent.archived) {
            e.preventDefault();
            void toggleActive(agent);
          } else if (bare && e.key === "p" && !agent.archived) {
            e.preventDefault();
            void cyclePriority(agent);
          } else onKeyDown?.(e);
        }}
        aria-current={selected ? "true" : undefined}
        aria-keyshortcuts={agent.archived ? "F" : "F A P Alt+ArrowUp Alt+ArrowDown"}
      >
        {/* The plate stays the thread's face; its status is a shape on the
            second line, before the agent, or in the sidebar a mark on the
            plate's edge. */}
        <AgentDot agent={agent} plate={<ThreadPlate agent={agent} size={18} />} unmarked={!compact} label={compact ? statusLabel(agent) : undefined} />
        <span className="row-main">
          <span className="row-top">
            <span className="row-name">
              <PriorityMark priority={priority} />
              {agent.name}
              <MachineTag id={agent.id} />
            </span>
            <span className="row-age">
              <AgentServerMark agentId={agent.id} />
              <RowMeter agent={agent.id} />
              <ThreadMarks agent={agent} />
              {safe && (
                <span className="row-mark mark-safe" role="img" title="Its last reply says it's safe to close" aria-label="Safe to close">
                  <ToneMark tone="good" />
                </span>
              )}
              {flagged && (
                <span className="row-mark mark-flag" role="img" title="Flagged for follow-up (F)" aria-label="Flagged for follow-up">
                  <FlagGlyph />
                </span>
              )}
              {pinned && (
                <span className="row-mark" role="img" title="Pinned: stays where you put it. Unpin from its menu." aria-label="Pinned">
                  <PinGlyph />
                </span>
              )}
              {relativeTime(agent.status_changed_at)}
            </span>
          </span>
          {oneLine ? (
            <span className="sr-only">{[odd && harness, stackedOn && `on top of ${stackedOn}`, detail].filter(Boolean).map((t) => `, ${t}`).join("")}</span>
          ) : (
            <span className="row-detail">
              {!compact && <AgentDot agent={agent} label={statusLabel(agent)} />}
              {/* The agent only when it isn't the one most threads use. */}
              {odd && <span className="row-agent">{harness}</span>}
              {stackedOn && (
                <span className="row-stack" title={`Its branch was cut from ${stackedOn}'s tip (New task's From)`}>
                  {odd && (
                    <span className="row-detail-separator" aria-hidden>
                      ·
                    </span>
                  )}
                  on top of {stackedOn}
                </span>
              )}
              {detail && (
                <>
                  {(odd || stackedOn) && (
                    <span className="row-detail-separator" aria-hidden>
                      ·
                    </span>
                  )}
                  <span className="row-prompt">{detail}</span>
                </>
              )}
              {!odd && <span className="sr-only">, {harness}</span>}
            </span>
          )}
        </span>
        {active && <span className="sr-only">, marked active</span>}
      </button>
      <DotAction agent={agent} />
    </>
  );
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The status dot as a button, over the row's dot: shown while the row is
 *  hovered or has the keyboard. An unread turn offers Mark seen (what
 *  opening it would send); a thread waiting on you offers Answer, which
 *  opens it read as a conversation, where its open question sits above
 *  the reply box. A sibling of the row, since a button can't hold one.
 *  After Orca's WorktreeCardStatusSlot (MIT, Copyright (c) 2026 Lovecast
 *  Inc.): src/renderer/src/components/sidebar/workspace-card/surface/. */
function DotAction({ agent }: { agent: Agent }) {
  const act = dotAction(agent);
  if (!act) return null;
  const seen = act === "seen";
  return (
    <button
      className={`dot-action is-${act}`}
      title={seen ? "Mark seen" : "Answer"}
      aria-label={seen ? `Mark ${agent.name} seen` : `Answer ${agent.name}`}
      onClick={(e) => {
        // Back to the row, since this button goes once its status changes.
        (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus();
        if (seen) void send("MarkAgentSeen", { id: agent.id }).catch((err) => flash(errText(err)));
        else {
          selectAgent(agent);
          setPaneMode("read");
        }
      }}
    >
      {seen ? <SeenGlyph /> : <AnswerGlyph />}
    </button>
  );
}

function SeenGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <path d="M1.8 5.2 4 7.4l4.2-4.8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function AnswerGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <path d="M4 2 1.5 4.5 4 7M1.8 4.5h4.4A2.3 2.3 0 0 1 8.5 6.8V8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
