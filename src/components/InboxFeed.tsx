// The Inbox page of the list column (the rail's Inbox): one feed, waiting
// first and then newest first, of what's waiting on you, what finished while
// you were away and what's flagged to follow up (inboxFeed.ts). A row opens
// its thread; on hover it offers what the old cards did: Answer, tick off,
// Archive. The row's layout: its face, then a title line with its kind and
// age, a line of what it says, and a muted line of where it lives.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/renderer/src/components/activity/inbox/ActivityInboxRow.tsx
import { useMemo, useState } from "react";
import { dismissAway, useAwaySince } from "../nebula/away";
import { request } from "../nebula/client";
import { awayAgents, inboxFeed, type FeedKind, type FeedRow } from "../nebula/inboxFeed";
import { isFollowUp, followUpAgents, toggleFlag } from "../nebula/organize";
import { afterClosing } from "../nebula/recentThreads";
import { lastPrompt, relativeTime, statusLabel, statusLine } from "../nebula/status";
import { flash, projectOfWorktree, setState, threadAgents, useAppState, waitingAgents } from "../nebula/store";
import { summarize } from "../nebula/turnsummary";
import { sameSession, type Agent } from "../nebula/types";
import { CheckGlyph, FlagGlyph, PriorityMark } from "./Organize";
import { ThreadPlate } from "./Plate";
import { QuickAnswer } from "./QuickAnswer";
import { ProjectDot } from "./SidebarParts";
import { AgentDot } from "./StatusDot";
import { selectAgent } from "./selectAgent";
import { topFacts, useTurn } from "./TurnStrip";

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
  const waiting = rows.filter((r) => r.kind === "waiting").length;
  const away = rows.some((r) => r.kind === "finished");
  return (
    <section className="feed" aria-label="Inbox">
      <header className="feed-head">
        <h2 title="Everything waiting on you, finished while you were away, or flagged to follow up, in every project. Waiting comes first, then the newest.">
          Inbox <span className="projects-count">{rows.length}</span>
        </h2>
        {waiting > 0 && <span className="feed-head-note">{waiting} waiting on you</span>}
        {away && (
          <button className="link-btn feed-clear" onClick={dismissAway} title="Take what finished while you were away out of the Inbox. Those flagged to follow up stay.">
            Clear finished
          </button>
        )}
      </header>
      {rows.length === 0 ? (
        <p
          className="feed-empty"
          title={loaded ? "Threads waiting on you, finished while you were away, or flagged to follow up show up here." : undefined}
        >
          {loaded ? (
            <>
              <span className="feed-empty-mark" aria-hidden>
                ✓
              </span>
              Nothing needs you
            </>
          ) : (
            "Loading…"
          )}
        </p>
      ) : (
        <ul className="feed-list">
          {rows.map((r) => (
            <FeedItem key={r.agent.id} row={r} answering={answering.has(r.agent.id)} onAnswer={() => toggleAnswer(r.agent.id)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function FeedItem({ row, answering, onAnswer }: { row: FeedRow; answering: boolean; onAnswer: () => void }) {
  const state = useAppState();
  const { agent, kind } = row;
  const project = projectOfWorktree(state, agent.worktree_id);
  const branch = state.worktrees[agent.worktree_id]?.branch;
  const selected = sameSession(state.selectedSession, { Agent: agent.id });
  const failed = agent.status === "terminated";
  const flagged = isFollowUp(state, agent.id);
  const label = failed && kind !== "waiting" ? "Stopped" : KIND[kind];
  const archive = () => {
    void request("ArchiveAgent", { id: agent.id })
      .then(() => flash(`Archived ${agent.name}`, 6000, { label: "Undo", run: () => void request("UnarchiveAgent", { id: agent.id }) }))
      .catch((e) => flash(e instanceof Error ? e.message : String(e)));
    if (selected) setState(afterClosing);
  };
  return (
    <li className={`feed-item is-${kind}${answering ? " is-answering" : ""}`}>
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
            {/* The kind is in the plate's status mark; only a flag adds one. */}
            {kind === "followup" && (
              <span className="feed-kind is-followup" title={label}>
                <FlagGlyph />
              </span>
            )}
            <span className="sr-only">, {label}</span>
            <span className="feed-age" title={kind === "followup" ? `Flagged ${new Date(row.at).toLocaleString()}` : new Date(row.at).toLocaleString()}>
              {relativeTime(row.at)}
            </span>
          </span>
          {kind === "waiting" ? (
            <span className="feed-text">{statusLine(agent) ?? lastPrompt(agent) ?? "Waiting on your reply"}</span>
          ) : agent.archived ? (
            <span className="feed-text">Archived</span>
          ) : failed ? (
            <span className="feed-text">
              <span className="feed-bad" aria-hidden>
                ✕{" "}
              </span>
              Stopped with an error
            </span>
          ) : (
            <DidLine agent={agent} />
          )}
          <span className="feed-where">
            <ProjectDot project={project} />
            <span className="feed-where-text">{[project?.name, branch].filter(Boolean).join(" · ")}</span>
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

/** What its last turn did, in a line, or your last prompt to it. */
function DidLine({ agent }: { agent: Agent }) {
  const state = useAppState();
  const turn = useTurn(agent);
  // Its two headline facts, as the line above the terminal shows them.
  const did = turn
    ? topFacts(summarize(turn, state.worktrees[agent.worktree_id]?.path ?? "").headline)
        .map((p) => p.text)
        .join(" · ")
    : lastPrompt(agent);
  return <span className="feed-text">{did || "Finished"}</span>;
}
