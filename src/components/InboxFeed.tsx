// The Inbox page of the list column (the rail's Inbox): one feed, waiting
// first and then newest first, of what's waiting on you, what finished while
// you were away and what's flagged to follow up (inboxFeed.ts), under small
// day headings. A row opens its thread; on hover it offers what the old cards
// did: Answer, tick off, Archive. The row's layout, in two lines: its face,
// name and its time, then where it lives (its project, and its branch when
// that isn't its main checkout's) and what it asks or its turn did, as marks.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/renderer/src/components/activity/inbox/ActivityInboxRow.tsx
import { memo, useCallback, useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { dismissAway, useAwaySince } from "../nebula/away";
import { request } from "../nebula/client";
import { awayAgents, feedGroups, feedTime, inboxFeed, type FeedGroupKey, type FeedKind, type FeedRow } from "../nebula/inboxFeed";
import { isAutoFollowUp, isFollowUp, followUpAgents, toggleFlag } from "../nebula/organize";
import { afterClosing } from "../nebula/recentThreads";
import { isReminder, onReminders, remindersVersion } from "../nebula/reminders";
import { lastPrompt, relativeTime, statusLabel, statusLine } from "../nebula/status";
import { flash, projectOfWorktree, setState, threadAgents, useAppState, waitingAgents } from "../nebula/store";
import { turnMarks } from "../nebula/turnMarks";
import type { Priority } from "../nebula/priority";
import { sameSession, type Agent, type Project } from "../nebula/types";
import { CheckGlyph, FlagGlyph, PriorityMark } from "./Organize";
import { AgentIcon } from "./AgentIcon";
import { QuickAnswer } from "./QuickAnswer";
import { ProjectIcon } from "./ProjectIcon";
import { AgentDot } from "./StatusDot";
import { selectAgent } from "./selectAgent";
import { useTurn } from "./TurnStrip";
import { TurnMarks } from "./TurnMarks";
import { Empty, newTask, Pending, ToneMark, useLoadPhase } from "./Marks";
import { usePipelineFailures } from "../nebula/pipelineFailuresLoad";
import { PipelineFailures } from "./PipelineFailureRow";
import { LeadAsks, useLeadsAsking } from "./LeadAsksRow";

/** The feed's rows, from the store: also the rail's count. */
export function useInboxFeed(): FeedRow[] {
  const state = useAppState();
  const since = useAwaySince();
  return useMemo(
    () => inboxFeed(waitingAgents(state), awayAgents(threadAgents(state), since), followUpAgents(state)),
    [state, since],
  );
}

const KIND: Record<FeedKind, string> = { waiting: "Waiting", finished: "Finished", followup: "Follow up" };
const GROUP: Record<FeedGroupKey, string> = {
  waiting: "Waiting on you",
  today: "Today",
  yesterday: "Yesterday",
  week: "Earlier this week",
  earlier: "Earlier",
};

/** The locale's first day of the week, 0 Sunday to 6 Saturday; Monday where
 *  the browser can't say. */
const WEEK_START = (() => {
  try {
    const loc = new Intl.Locale(navigator.language) as Intl.Locale & { weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number } };
    const first = (loc.getWeekInfo?.() ?? loc.weekInfo)?.firstDay;
    return typeof first === "number" ? first % 7 : 1;
  } catch {
    return 1;
  }
})();

/** The time, moved on once a minute. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** What a row shows that it reads from the store, worked out once by the
 *  list so a row only draws again when its own part changes. */
type RowView = {
  project: Project | undefined;
  /** Its branch, when it isn't the one its project's main checkout is on. */
  branch: string | null;
  root: string;
  selected: boolean;
  flagged: boolean;
  /** Flagged by you, not by the app when a turn ended unseen. */
  yourFlag: boolean;
  /** Flagged by a reminder that came due (S120). */
  reminder: boolean;
  priority: Priority | undefined;
};

export function InboxFeed() {
  const rows = useInboxFeed();
  // Failing n8n pipelines (S146), as their own group above the threads.
  const pipes = usePipelineFailures();
  // Leads with questions for you (S149), above everything.
  const asking = useLeadsAsking();
  const total = rows.length + pipes.rows.length + asking.length;
  const state = useAppState();
  const uid = useId();
  useSyncExternalStore(onReminders, remindersVersion);
  // The clock the rows' ages count from, a minute at a time, so a memoized
  // row still moves on from "4m".
  const now = useMinute();
  // Waiting rows opened to answer from here, by agent id.
  const [answering, setAnswering] = useState<Set<string>>(() => new Set());
  const toggleAnswer = useCallback(
    (id: string) =>
      setAnswering((open) => {
        const next = new Set(open);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    [],
  );
  // Answered, or moved on by itself: its panel doesn't open again next time.
  useEffect(() => {
    const waits = new Set(rows.filter((r) => r.kind === "waiting").map((r) => r.agent.id));
    setAnswering((open) => ([...open].every((id) => waits.has(id)) ? open : new Set([...open].filter((id) => waits.has(id)))));
  }, [rows]);
  const mainBranch = useMemo(() => {
    const out: Record<string, string> = {};
    for (const w of Object.values(state.worktrees)) if (w.is_main) out[w.project_id] = w.branch;
    return out;
  }, [state.worktrees]);
  const view = (agent: Agent): RowView => {
    const wt = state.worktrees[agent.worktree_id];
    const flagged = isFollowUp(state, agent.id);
    return {
      project: projectOfWorktree(state, agent.worktree_id),
      branch: wt && wt.branch !== mainBranch[wt.project_id] ? wt.branch : null,
      root: wt?.path ?? "",
      selected: sameSession(state.selectedSession, { Agent: agent.id }),
      flagged,
      yourFlag: flagged && !isAutoFollowUp(state, agent.id),
      reminder: isReminder(agent.id, state.prefs.followUps?.[agent.id]),
      priority: state.prefs.taskPriorities?.[agent.id],
    };
  };
  const away = rows.some((r) => r.kind === "finished");
  const load = useLoadPhase(!state.loaded);
  return (
    <section className={`feed${load.fresh ? " is-loaded" : ""}`} aria-label="Inbox" aria-busy={load.phase !== "content" || undefined}>
      <header className="feed-head">
        <h2 title="Everything waiting on you, finished while you were away, or flagged to follow up, in every project, and pipelines that failed. Waiting comes first, then the newest.">
          Inbox <span className="projects-count">{total} {total === 1 ? "item" : "items"}</span>
        </h2>
        {away && (
          <button className="link-btn feed-clear" onClick={dismissAway} title="Take what finished while you were away out of the Inbox. Those flagged to follow up stay.">
            Clear finished
          </button>
        )}
      </header>
      {load.phase !== "content" ? (
        <Pending phase={load.phase} rows={4} />
      ) : total === 0 ? (
        <Empty
          icon="inbox"
          mark={state.loaded ? "good" : "none"}
          line={state.loaded ? "Nothing needs you. Threads waiting on you, finished or flagged to follow up land here." : "Loading…"}
          action={state.loaded ? { label: "New task", keys: "⌘N", run: newTask } : undefined}
        />
      ) : (
        <>
          <LeadAsks rows={asking} now={now} />
          <PipelineFailures rows={pipes.rows} base={pipes.base} now={now} />
          {feedGroups(rows, now, WEEK_START).map((g) => (
            <section key={g.key} className={`feed-group is-${g.key}`} aria-labelledby={`${uid}-${g.key}`}>
              <h3 className="feed-day" id={`${uid}-${g.key}`}>
                {GROUP[g.key]}
                {g.key === "waiting" && <span className="feed-day-count">{g.rows.length}</span>}
              </h3>
              <ul className="feed-list">
                {g.rows.map((r) => (
                  <FeedItem
                    key={r.agent.id}
                    agent={r.agent}
                    kind={r.kind}
                    at={r.at}
                    group={g.key}
                    now={now}
                    {...view(r.agent)}
                    answering={r.kind === "waiting" && answering.has(r.agent.id)}
                    onAnswer={toggleAnswer}
                  />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </section>
  );
}

const FeedItem = memo(function FeedItem({
  agent,
  kind,
  at,
  group,
  now,
  project,
  branch,
  root,
  selected,
  flagged,
  yourFlag,
  reminder,
  priority,
  answering,
  onAnswer,
}: RowView & {
  agent: Agent;
  kind: FeedKind;
  at: number;
  group: FeedGroupKey;
  /** The minute the ages count from (InboxFeed's clock). */
  now: number;
  answering: boolean;
  onAnswer: (id: string) => void;
}) {
  const failed = agent.status === "terminated";
  const label = failed && kind !== "waiting" ? "Stopped" : reminder && kind === "followup" ? "Reminder" : KIND[kind];
  // The edge only where a row went wrong: in the waiting group its heading
  // and the plate's mark already say it waits on you.
  const edge = failed ? " has-edge is-failed" : "";
  const archive = () => {
    void request("ArchiveAgent", { id: agent.id })
      .then(() => flash(`Archived ${agent.name}`, 6000, { label: "Undo", run: () => void request("UnarchiveAgent", { id: agent.id }) }))
      .catch((e) => flash(e instanceof Error ? e.message : String(e)));
    if (selected) setState(afterClosing);
  };
  const when = new Date(at).toLocaleString();
  return (
    <li className={`feed-item is-${kind}${edge}${answering ? " is-answering" : ""}`}>
      <button
        className={`feed-row${selected ? " is-selected" : ""}${agent.unseen ? " is-unseen" : ""}`}
        data-agent={agent.id}
        aria-current={selected ? "true" : undefined}
        onClick={() => selectAgent(agent)}
      >
        <AgentDot agent={agent} label={statusLabel(agent)} plate={<AgentIcon agent={agent} size={18} />} />
        <span className="feed-main">
          <span className="feed-top">
            <span className="feed-name">
              <PriorityMark priority={priority} />
              {agent.name}
            </span>
            {reminder && kind === "followup" ? (
              <span className="feed-kind is-reminder" title={`You asked to be reminded, ${new Date(at).toLocaleString()}`}>
                Reminder
              </span>
            ) : (
              yourFlag && (
                <span className="feed-kind is-followup" title="Flagged to follow up">
                  <FlagGlyph />
                </span>
              )
            )}
            {!(reminder && kind === "followup") && <span className="sr-only">, {label}</span>}
            {/* Under a day's heading, the time of day, weekday or date rather
                than an age that could read as another day. */}
            <span className="feed-age" title={kind === "followup" ? `Flagged ${when}` : when}>
              {feedTime(group, at, (t) => relativeTime(t, now))}
            </span>
          </span>
          {/* Waiting: the question alone, where it lives on hover. */}
          <span className="feed-sub" title={kind === "waiting" ? [project?.name, branch].filter(Boolean).join(" · ") : undefined}>
            {kind !== "waiting" && <Where project={project} branch={branch} />}
            {kind === "waiting" ? (
              <span className="feed-text">{statusLine(agent) ?? lastPrompt(agent) ?? "Waiting on your reply"}</span>
            ) : agent.archived ? (
              <span className="feed-text is-quiet">Archived</span>
            ) : failed ? (
              <span className="feed-text is-bad">
                <ToneMark tone="bad" />
                Stopped
              </span>
            ) : (
              <DidMarks agent={agent} root={root} />
            )}
          </span>
        </span>
        {kind === "waiting" && project && <span className="sr-only">, in {[project.name, branch].filter(Boolean).join(", ")}</span>}
        {agent.unseen && <span className="sr-only">, unread</span>}
      </button>
      <span className="feed-actions">
        {kind === "waiting" && (
          <button
            className={`feed-act${answering ? " is-on" : ""}`}
            onClick={() => onAnswer(agent.id)}
            aria-expanded={answering}
            aria-label={`${answering ? "Hide" : "Answer"} ${agent.name} here`}
            title={answering ? "Hide" : "Answer without opening it"}
          >
            {answering ? "Hide" : "Answer"}
          </button>
        )}
        {flagged && kind !== "waiting" && (
          <button className="feed-act is-icon" onClick={() => void toggleFlag(agent)} aria-label={`Clear the flag on ${agent.name}`} title="Done: clear the flag">
            <CheckGlyph />
          </button>
        )}
        {kind !== "waiting" && !agent.archived && (
          <button className="feed-act" onClick={archive} aria-label={`Archive ${agent.name}`} title="Archive it; Undo brings it back">
            Archive
          </button>
        )}
      </span>
      {answering && <QuickAnswer agent={agent} onOpen={() => selectAgent(agent)} />}
    </li>
  );
});

/** Where a row lives: its project's icon and name, small, and its branch as
 *  a chip when it isn't the one the project's main checkout is on. */
function Where({ project, branch }: { project: Project | undefined; branch: string | null }) {
  return (
    <span className="feed-where">
      {project && <ProjectIcon project={project} size={12} />}
      {project && <span className="feed-where-name">{project.name}</span>}
      {branch && (
        <span className="feed-branch" title={branch}>
          {branch}
        </span>
      )}
    </span>
  );
}

/** What its last turn did, as marks, or your last prompt to it. */
function DidMarks({ agent, root }: { agent: Agent; root: string }) {
  const turn = useTurn(agent);
  const marks = useMemo(() => (turn ? turnMarks(turn, root) : []), [turn, root]);
  if (marks.length) return <TurnMarks marks={marks} />;
  return <span className="feed-text is-quiet">{lastPrompt(agent) || "Finished"}</span>;
}
