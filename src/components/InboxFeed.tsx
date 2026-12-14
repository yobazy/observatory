// The Inbox page of the list column (the rail's Inbox): one feed, waiting
// first and then newest first, of what's waiting on you, what finished while
// you were away and what's flagged to follow up (inboxFeed.ts), under small
// day headings. A row opens its thread; on hover it offers what the old cards
// did: Answer, tick off, Archive. The row's layout, in two lines: its face,
// name and age, then where it lives (its project, and its branch when that
// isn't the default) and what it asks or what its turn did, as marks.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/renderer/src/components/activity/inbox/ActivityInboxRow.tsx
import { useMemo, useState } from "react";
import { dismissAway, useAwaySince } from "../nebula/away";
import { request } from "../nebula/client";
import { awayAgents, feedGroups, inboxFeed, type FeedGroupKey, type FeedKind, type FeedRow } from "../nebula/inboxFeed";
import { isAutoFollowUp, isFollowUp, followUpAgents, toggleFlag } from "../nebula/organize";
import { afterClosing } from "../nebula/recentThreads";
import { lastPrompt, relativeTime, statusLabel, statusLine } from "../nebula/status";
import { flash, projectOfWorktree, setState, threadAgents, useAppState, waitingAgents } from "../nebula/store";
import { turnMarks } from "../nebula/turnMarks";
import { sameSession, type Agent, type Project } from "../nebula/types";
import { CheckGlyph, FlagGlyph, PriorityMark } from "./Organize";
import { ThreadPlate } from "./Plate";
import { QuickAnswer } from "./QuickAnswer";
import { ProjectIcon } from "./ProjectIcon";
import { AgentDot } from "./StatusDot";
import { selectAgent } from "./selectAgent";
import { useTurn } from "./TurnStrip";
import { TurnMarks } from "./TurnMarks";
import { Empty, ToneMark } from "./Marks";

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
const GROUP: Record<FeedGroupKey, string> = { waiting: "Waiting on you", today: "Today", yesterday: "Yesterday", week: "This week", earlier: "Earlier" };

export function InboxFeed() {
  const rows = useInboxFeed();
  const { loaded } = useAppState();
  // Waiting rows opened to answer from here, by agent id.
  const [answering, setAnswering] = useState<Set<string>>(() => new Set());
  const toggleAnswer = (id: string) =>
    setAnswering((open) => {
      const next = new Set(open);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const away = rows.some((r) => r.kind === "finished");
  return (
    <section className="feed" aria-label="Inbox">
      <header className="feed-head">
        <h2 title="Everything waiting on you, finished while you were away, or flagged to follow up, in every project. Waiting comes first, then the newest.">
          Inbox <span className="projects-count">{rows.length}</span>
        </h2>
        {away && (
          <button className="link-btn feed-clear" onClick={dismissAway} title="Take what finished while you were away out of the Inbox. Those flagged to follow up stay.">
            Clear finished
          </button>
        )}
      </header>
      {rows.length === 0 ? (
        <Empty
          mark={loaded ? "good" : "none"}
          line={loaded ? "Nothing needs you" : "Loading…"}
          title={loaded ? "Threads waiting on you, finished while you were away, or flagged to follow up show up here." : undefined}
        />
      ) : (
        feedGroups(rows, Date.now()).map((g) => (
          <section key={g.key} className={`feed-group is-${g.key}`} aria-labelledby={`feed-group-${g.key}`}>
            <h3 className="feed-day" id={`feed-group-${g.key}`}>
              {GROUP[g.key]}
              {g.key === "waiting" && <span className="feed-day-count">{g.rows.length}</span>}
            </h3>
            <ul className="feed-list">
              {g.rows.map((r) => (
                <FeedItem key={r.agent.id} row={r} answering={answering.has(r.agent.id)} onAnswer={() => toggleAnswer(r.agent.id)} />
              ))}
            </ul>
          </section>
        ))
      )}
    </section>
  );
}

function FeedItem({ row, answering, onAnswer }: { row: FeedRow; answering: boolean; onAnswer: () => void }) {
  const state = useAppState();
  const { agent, kind } = row;
  const project = projectOfWorktree(state, agent.worktree_id);
  const worktree = state.worktrees[agent.worktree_id];
  const selected = sameSession(state.selectedSession, { Agent: agent.id });
  const failed = agent.status === "terminated";
  const flagged = isFollowUp(state, agent.id);
  // The flag you set; the app's own, on a turn that ended unseen, is what
  // most rows here are, so it says nothing a row can tell apart.
  const yourFlag = flagged && !isAutoFollowUp(state, agent.id);
  const label = failed && kind !== "waiting" ? "Stopped" : KIND[kind];
  // The edge only where the row asks something of you: waiting, or stopped.
  const edge = kind === "waiting" ? " has-edge is-needs" : failed ? " has-edge is-failed" : "";
  const archive = () => {
    void request("ArchiveAgent", { id: agent.id })
      .then(() => flash(`Archived ${agent.name}`, 6000, { label: "Undo", run: () => void request("UnarchiveAgent", { id: agent.id }) }))
      .catch((e) => flash(e instanceof Error ? e.message : String(e)));
    if (selected) setState(afterClosing);
  };
  return (
    <li className={`feed-item is-${kind}${edge}${answering ? " is-answering" : ""}`}>
      <button
        className={`feed-row${selected ? " is-selected" : ""}${agent.unseen ? " is-unseen" : ""}`}
        data-agent={agent.id}
        aria-current={selected ? "true" : undefined}
        onClick={() => selectAgent(agent)}
      >
        <AgentDot agent={agent} label={statusLabel(agent)} plate={<ThreadPlate agent={agent} size={18} />} />
        <span className="feed-main">
          <span className="feed-top">
            <span className="feed-name">
              <PriorityMark priority={state.prefs.taskPriorities?.[agent.id]} />
              {agent.name}
            </span>
            {yourFlag && (
              <span className="feed-kind is-followup" title="Flagged to follow up">
                <FlagGlyph />
              </span>
            )}
            <span className="sr-only">, {label}</span>
            <span className="feed-age" title={kind === "followup" ? `Flagged ${new Date(row.at).toLocaleString()}` : new Date(row.at).toLocaleString()}>
              {relativeTime(row.at)}
            </span>
          </span>
          <span className="feed-sub">
            <Where project={project} branch={worktree?.branch} main={!!worktree?.is_main} />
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
              <DidMarks agent={agent} />
            )}
          </span>
        </span>
        {agent.unseen && <span className="sr-only">, unread</span>}
      </button>
      <span className="feed-actions">
        {kind === "waiting" && (
          <button
            className={`feed-act${answering ? " is-on" : ""}`}
            onClick={onAnswer}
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
}

/** Where a row lives: its project's icon and name, small, and its branch as
 *  a chip when it isn't the default one (main or master, or the project's
 *  own checkout). */
function Where({ project, branch, main }: { project: Project | undefined; branch: string | undefined; main: boolean }) {
  const odd = branch && !main && !/^(main|master)$/.test(branch);
  return (
    <span className="feed-where">
      {project && <ProjectIcon project={project} size={12} />}
      {project && <span className="feed-where-name">{project.name}</span>}
      {odd && (
        <span className="feed-branch" title={branch}>
          {branch}
        </span>
      )}
    </span>
  );
}

/** What its last turn did, as marks, or your last prompt to it. */
function DidMarks({ agent }: { agent: Agent }) {
  const state = useAppState();
  const turn = useTurn(agent);
  const marks = turn ? turnMarks(turn, state.worktrees[agent.worktree_id]?.path ?? "") : [];
  if (marks.length) return <TurnMarks marks={marks} />;
  return <span className="feed-text is-quiet">{lastPrompt(agent) || "Finished"}</span>;
}
