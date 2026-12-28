// A thread's row in the task list, in two calm lines: its plate (its status
// a mark on the edge), name, marks and age, with a dot at the right edge for
// a turn you haven't read; then a coloured word for what it's doing (Needs
// you, Working, Ready for review, Failed, Done), its agent when it isn't the
// usual one, and its latest line (or branch). In the river sidebar
// (`compact`) the second line is smaller and fainter, its word still in colour.
// Hovering it, or reaching it from the keyboard, turns the plate into the one
// thing the status asks of you (DotAction). The newest pictures it made sit
// under it (RowMade), smaller in the river.
import { nameIn } from "../nebula/copies";
import { createContext, Fragment, useContext } from "react";
import { flash, setState, useAppState } from "../nebula/store";
import { send } from "../nebula/client";
import { setPaneMode } from "../nebula/pane";
import { dotAction } from "../nebula/statusShape";
import { speaker, threadLabel, useStandings } from "../nebula/standingNow";
import { harnessLabel, relativeTime, statusLine, usualHarness } from "../nebula/status";
import { rowDetail } from "../nebula/rowLine";
import { useLeadActs } from "../nebula/leadActions";
import { reportText } from "../nebula/workerReport";
import type { Agent } from "../nebula/types";
import type { Item } from "../nebula/itemsNow";
import { useItemFacts } from "../nebula/itemsNow";
import { asOne } from "../nebula/workItems";
import { ItemLine, ItemUnread, ReviewOpen } from "./StageLine";
import { activeClick, isActive, isAutoFollowUp, isFollowUp, isPinned, threadRowKey } from "../nebula/organize";
import { useVerdict } from "../nebula/verdicts";
import { warmth } from "../nebula/warmth";
import { AgentServerMark } from "./Run";
import { RowMeter } from "./HealthParts";
import { FlagGlyph, PinGlyph, PriorityMark, ThreadMarks, useTaskColorStyle } from "./Organize";
import { AgentIcon } from "./AgentIcon";
import { AgentDot } from "./StatusDot";
import { StateWord } from "./StateWord";
import { MachineTag } from "./MachineTag";
import { ToneMark } from "./Marks";
import { useStackedOn } from "../nebula/stacks";
import { asksNow, useAsks } from "../nebula/decisions";
import { markDone } from "../nebula/markDone";
import { doneDeps } from "./doneDeps";
import { RowMade } from "./RowMade";
import type { useRowMenu } from "./RowMenu";
import { selectAgent } from "./Sidebar";

/** Tasks picked with ⇧⌘-click (a range) or ⌘-click (one at a time), to act
 *  on together. `click` handles a modified click and says if it did. */
export type Picks = { ids: Set<string>; click: (e: React.MouseEvent, id: string) => boolean };
export const PicksContext = createContext<Picks | null>(null);

export type OpenMenu = ReturnType<typeof useRowMenu>["openFor"];

export function AgentRow({
  agent,
  item = alone(agent),
  compact,
  onMenu,
  onKeyDown,
}: {
  /** The thread it's titled by. */
  agent: Agent;
  /** The piece of work it's a row for (S161); the thread alone, unset. */
  item?: Item;
  compact?: boolean;
  onMenu: OpenMenu;
  onKeyDown?: (e: React.KeyboardEvent) => void;
}) {
  const state = useAppState();
  const openId = state.selectedSession && "Agent" in state.selectedSession ? state.selectedSession.Agent : null;
  const selected = item.threads.some((t) => t.id === openId);
  // Its status is whichever of its threads speaks for it.
  const one = asOne(item);
  const of = item.speaks;
  useStandings();
  const says = speaker(item);
  // A lead-started task's DONE report, once it has one (workerReport.ts).
  const report = useLeadActs().tasks.find((t) => t.agentId === agent.id)?.report;
  const detail = rowDetail(agent, statusLine(agent), report ? reportText(report) : null, nameIn(state.worktrees[agent.worktree_id]));
  const stackedOn = useStackedOn(agent.worktree_id);
  const pinned = !agent.archived && item.threads.some((t) => isPinned(state, t));
  // Your flag; the app's own, on a turn that ended unseen, would be on most
  // rows and say nothing a row can tell apart (the Inbox lists those).
  const flagged = item.threads.some((t) => isFollowUp(state, t.id) && !isAutoFollowUp(state, t.id));
  const active = item.threads.some((t) => isActive(state, t));
  const priority = agent.archived ? undefined : state.prefs.taskPriorities?.[agent.id];
  const colorStyle = useTaskColorStyle(agent);
  const picks = useContext(PicksContext);
  const isPicked = picks?.ids.has(agent.id) ?? false;
  const safe = useVerdict(agent)?.tone === "done" && item.speaks === agent;
  const warm = agent.archived ? 0 : warmth(of.status, of.status_changed_at, Date.now());
  const harness = harnessLabel(agent);
  const odd = harness !== usualHarness(state.agents);
  return (
    <>
      <button
        className={`row row-${of.status}${compact ? " is-compact" : ""}${warm ? ` warm-${warm}` : ""}${selected ? " is-selected" : ""}${isPicked ? " is-picked" : ""}${one.unseen ? " is-unseen" : ""}${active ? " is-active" : ""}${colorStyle ? " has-color" : ""}`}
        data-agent={agent.id}
        style={colorStyle}
        onClick={(e) => activeClick(e, agent) || picks?.click(e, agent.id) || setState((s) => ({ selectedProject: s.worktrees[agent.worktree_id]?.project_id ?? s.selectedProject, selectedSession: { Agent: item.opens.id } }))}
        onContextMenu={(e) => onMenu(e, { Agent: agent })}
        aria-pressed={picks?.ids.size ? isPicked : undefined}
        // F flags the task to come back to, or clears the flag; A marks it
        // active (still working on it); P steps its priority.
        onKeyDown={(e) => threadRowKey(e, agent) || onKeyDown?.(e)}
        aria-current={selected ? "true" : undefined}
        aria-keyshortcuts={agent.archived ? "F" : "F A P Alt+ArrowUp Alt+ArrowDown"}
      >
        {/* The icon identifies the builder. The active stage supplies the
            status mark and the word on the second line. */}
        <AgentDot agent={of} plate={<AgentIcon agent={agent} size={18} />} label={says === agent ? threadLabel(agent) : `Its review: ${threadLabel(says)}`} />
        <span className="row-main">
          <span className="row-top">
            <span className="row-name">
              <PriorityMark priority={priority} />
              {agent.name}
              {/* In the river, its branch carries the tag. */}
              {!compact && <MachineTag id={agent.id} />}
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
              {relativeTime(of.status_changed_at)}
              <ItemUnread item={item} />
            </span>
          </span>
          <span className="row-detail">
            <ItemLine item={item} plain={<>
            <StateWord agent={agent} />
            {[
              // The agent only when it isn't the one most threads use.
              odd && <span className="row-agent">{harness}</span>,
              stackedOn && (
                <span className="row-stack" title={`Its branch was cut from ${stackedOn}'s tip (New task's From)`}>
                  on top of {stackedOn}
                </span>
              ),
              detail && <span className="row-prompt">{detail}</span>,
            ]
              .filter(Boolean)
              .map((part, i) => (
                <Fragment key={i}>
                  <span className="row-detail-separator" aria-hidden>
                    ·
                  </span>
                  {part}
                </Fragment>
              ))}
            </>} />
            {!odd && <span className="sr-only">, {harness}</span>}
          </span>
        </span>
        {active && <span className="sr-only">, marked active</span>}
      </button>
      <DotAction item={item} />
      <ReviewOpen item={item} />
      <RowMade agent={agent} compact={compact} />
    </>
  );
}

/** A thread on its own, as a piece of work. */
const alone = (a: Agent): Item => ({ key: a.id, group: { key: a.id, worktree: "", builder: a.id, reviewers: [] }, lead: a, builder: a, reviewers: [], threads: [a], asks: [], speaks: a, opens: a });

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The status dot as a button, over the row's dot: shown while the row is
 *  hovered or has the keyboard. An unread turn offers Mark seen (what
 *  opening it would send); a thread waiting on you offers Answer, which
 *  opens it read as a conversation, where its open question sits above
 *  the reply box; one at rest with nothing to decide offers Done, which
 *  archives it with Undo (markDone.ts). A sibling of the row, since a
 *  button can't hold one.
 *  After Orca's WorktreeCardStatusSlot (MIT, Copyright (c) 2026 Lovecast
 *  Inc.): src/renderer/src/components/sidebar/workspace-card/surface/. */
function DotAction({ item }: { item: Item }) {
  const agent = item.speaks;
  const { queue } = useAppState();
  useItemFacts();
  const own = dotAction(agent, { asks: useAsks(agent), queued: !!queue[agent.id]?.length });
  // Done is of the whole piece of work: once every thread in it is at rest.
  const rest = item.threads.filter((t) => t !== agent);
  const act = own === "done" && rest.some((t) => dotAction(t, { asks: asksNow(t), queued: !!queue[t.id]?.length }) !== "done") ? null : own;
  if (!act) return null;
  const { title, label, glyph } = DOT[act];
  return (
    <button
      className={`dot-action is-${act}`}
      title={title}
      aria-label={label(item.lead.name)}
      onClick={(e) => {
        // Back to the row, since this button goes once its status changes.
        (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus();
        if (act === "seen") for (const t of item.threads.filter((x) => x.unseen)) void send("MarkAgentSeen", { id: t.id }).catch((err) => flash(errText(err)));
        else if (act === "done") void markDone(item.lead.id, doneDeps, item.threads.filter((t) => t !== item.lead).map((t) => t.id));
        else {
          selectAgent(agent);
          setPaneMode("read");
        }
      }}
    >
      {glyph}
    </button>
  );
}

const DOT = {
  seen: { title: "Mark seen", label: (name: string) => `Mark ${name} seen`, glyph: <SeenGlyph /> },
  answer: { title: "Answer", label: (name: string) => `Answer ${name}`, glyph: <AnswerGlyph /> },
  done: { title: "Done: archive it", label: (name: string) => `Mark ${name} done`, glyph: <DoneGlyph /> },
};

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

/** Done: a check in a ring. */
function DoneGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
      <circle cx="6" cy="6" r="4.9" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M3.9 6.1 5.4 7.6 8.2 4.6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
