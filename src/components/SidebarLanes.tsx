// The sidebar's cards across every project: Waiting on you on top in both
// groupings, and in By status the whole list as lanes (waiting, active, working,
// finished while you were away, follow up), each row naming its project.
import { useMemo, useState } from "react";
import { projectOfWorktree, threadAgents, useAppState, waitingAgents } from "../nebula/store";
import { lastPrompt, relativeTime } from "../nebula/status";
import type { Agent } from "../nebula/types";
import { QuickAnswer } from "./QuickAnswer";
import { AwayDigest } from "./AwayDigest";
import { FlagGlyph, FollowUps, PriorityMark } from "./Organize";
import { ParkNotice } from "./Park";
import { AskGlyph, ProjectDot } from "./SidebarParts";
import { selectAgent } from "./selectAgent";
import { ActiveCard } from "./SidebarChips";
import { MachineTag } from "./MachineTag";

/** Sessions stopped until you answer them, from every project; each can be
 *  answered from here. */
export function WaitingCard() {
  const state = useAppState();
  const waiting = useMemo(() => waitingAgents(state), [state]);
  // Waiting rows opened to answer from here, by agent id.
  const [answering, setAnswering] = useState<Set<string>>(() => new Set());
  const toggleAnswer = (id: string) =>
    setAnswering((open) => {
      const next = new Set(open);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  if (!waiting.length) return null;
  return (
    <section className="side-card waiting" aria-label="Sessions waiting on you">
      <h2
        className="side-card-head"
        title="Sessions stopped until you answer them: a question, a permission prompt or a menu. Click one to open it, or Answer to reply from here."
      >
        <AskGlyph />
        <span className="side-card-title">Waiting on you</span> <span className="side-card-count">{waiting.length}</span>
      </h2>
      <ul>
        {waiting.map((a) => {
          const open = answering.has(a.id);
          const project = projectOfWorktree(state, a.worktree_id);
          return (
            <li key={a.id} className={open ? "is-answering" : undefined}>
              <button
                className="side-row"
                onClick={() => selectAgent(a)}
                title={`${a.name}, in ${project?.name ?? "its project"}, is waiting on you.${lastPrompt(a) ? `\nYou asked: ${lastPrompt(a)}` : ""}\nClick to open it.`}
              >
                <span className="side-row-name">
                  {a.name}
                  <MachineTag id={a.id} />
                  <PriorityMark priority={state.prefs.taskPriorities?.[a.id]} />
                  {state.prefs.followUps?.[a.id] !== undefined && (
                    <span className="waiting-flag" role="img" aria-label="Flagged for follow-up" title="Flagged for follow-up">
                      <FlagGlyph />
                    </span>
                  )}
                </span>
                <span className="side-row-age">{relativeTime(a.status_changed_at)}</span>
                <span className="side-row-sub">
                  <ProjectDot project={project} />
                  <span className="side-row-text">{project?.name}</span>
                </span>
              </button>
              <button
                className={`waiting-answer${open ? " is-on" : ""}`}
                onClick={() => toggleAnswer(a.id)}
                aria-expanded={open}
                aria-label={`${open ? "Hide" : "Answer"} ${a.name} here`}
                title={open ? "Hide" : "Answer without opening it"}
              >
                {open ? "Hide" : "Answer"}
              </button>
              {open && <QuickAnswer agent={a} onOpen={() => selectAgent(a)} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Rows shown in Working before "Show all". */
const WORKING_ROWS = 6;

/** What's working right now, in every project, latest start first. */
function WorkingCard() {
  const state = useAppState();
  const [all, setAll] = useState(false);
  const working = threadAgents(state)
    .filter((a) => !a.archived && a.status === "running")
    .sort((a, b) => b.status_changed_at - a.status_changed_at);
  if (!working.length) return null;
  return (
    <section className="side-card working" aria-label="Working">
      <h2 className="side-card-head" title="Sessions working right now, in every project. Click one to open it.">
        <span className="side-card-dot" aria-hidden />
        <span className="side-card-title">Working</span> <span className="side-card-count">{working.length}</span>
      </h2>
      <ul>
        {(all ? working : working.slice(0, WORKING_ROWS)).map((a) => (
          <WorkingRow key={a.id} agent={a} />
        ))}
      </ul>
      {working.length > WORKING_ROWS && (
        <button className="link-btn side-card-more" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${working.length}`}
        </button>
      )}
    </section>
  );
}

function WorkingRow({ agent }: { agent: Agent }) {
  const state = useAppState();
  const project = projectOfWorktree(state, agent.worktree_id);
  return (
    <li>
      <button className="side-row" onClick={() => selectAgent(agent)} title={`${agent.name}, in ${project?.name ?? "its project"}, is working.\nClick to open it.`}>
        <span className="side-row-name">{agent.name}</span>
        <span className="side-row-age">{relativeTime(agent.status_changed_at)}</span>
        <span className="side-row-sub">
          <ProjectDot project={project} />
          <span className="side-row-text">
            {project?.name}
            {lastPrompt(agent) ? ` · ${lastPrompt(agent)}` : ""}
          </span>
        </span>
      </button>
    </li>
  );
}

/** By status: every lane, top to bottom by how soon it needs you. */
export function StatusLanes() {
  const state = useAppState();
  const marks = state.prefs.activeThreads ?? {};
  const quiet = !threadAgents(state).some(
    (a) => !a.archived && (a.status === "needs_feedback" || a.status === "running" || a.unseen || marks[a.id] !== undefined),
  );
  return (
    <div className="status-lanes">
      <WaitingCard />
      <ActiveCard />
      <WorkingCard />
      <AwayDigest onOpen={selectAgent} />
      <ParkNotice />
      <FollowUps />
      {quiet && <p className="lanes-quiet">Nothing is waiting, active, working or unread. By project shows every thread.</p>}
    </div>
  );
}
