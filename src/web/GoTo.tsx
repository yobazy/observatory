// Go to on the phone (S104): a search button in the Threads tab's header
// opens a sheet that finds any project or thread, with what needs you and
// what's new marked. The ranking is shared with the iPhone app (goTo.ts).
// In an open thread, "Next needing you ›" goes to the next thread waiting
// on you.
import { treeName } from "../nebula/copies";
import { itemsIn } from "../nebula/itemsNow";
import { asOne } from "../nebula/workItems";
import { useMemo, useRef, useState } from "react";
import { daemonName, getState, projectAgents, projectOfWorktree, setState, sortedProjects, threadAgents, useAppState, waitingAgents, type State } from "../nebula/store";
import { goToLabel, nextWaiting, rank, type GoToItem } from "../nebula/goTo";
import { threadLabel } from "../nebula/standingNow";
import { lastPrompt } from "../nebula/status";
import { lastPromptedAt } from "../nebula/threadOrder";
import { openOnPick, setSidebarPrefs } from "../nebula/sidebarLayout";
import type { Agent, Project } from "../nebula/types";
import { selectAgent } from "../components/selectAgent";
import { ProjectIcon } from "../components/ProjectIcon";
import { AgentDot } from "../components/StatusDot";
import { useMachines } from "./machineWatch";
import { Sheet } from "./Sheet";
import "./goto.css";

type Row = GoToItem & ({ kind: "project"; project: Project } | { kind: "thread"; agent: Agent; sub: string });

/** With nothing typed: at least this many threads, topped up with recent ones. */
const EMPTY_THREADS = 5;
const EMPTY_PROJECTS = 6;
const FOUND_PROJECTS = 5;
const FOUND_THREADS = 40;

const firstLine = (text: string | null) => text?.split("\n").find((l) => l.trim())?.trim() ?? "";

/** Every project and every thread not put away, as Go to's rows. */
function rowsOf(s: State, here: string | null): Row[] {
  const projects: Row[] = sortedProjects(s).map((p) => {
    const agents = projectAgents(s, p.id);
    return {
      kind: "project",
      project: p,
      name: p.name,
      needsYou: false,
      isNew: false,
      machine: s.machineOf[p.id] ?? here,
      recentAt: Math.max(0, ...agents.map((a) => Math.max(lastPromptedAt(a), a.status_changed_at))),
      extra: p.name === daemonName(p) ? [] : [daemonName(p)],
    };
  });
  const threads: Row[] = itemsIn(s, threadAgents(s).filter((a) => !a.archived))
    .map((item) => {
      const a = asOne(item);
      const project = projectOfWorktree(s, a.worktree_id);
      const branch = s.worktrees[a.worktree_id] ? treeName(s.worktrees[a.worktree_id]) : "";
      return {
        kind: "thread",
        agent: a,
        name: a.name,
        sub: [project?.name, branch].filter(Boolean).join(" · "),
        needsYou: a.status === "needs_feedback",
        isNew: a.unseen,
        machine: s.machineOf[a.id] ?? here,
        recentAt: Math.max(lastPromptedAt(a), a.status_changed_at),
        extra: [branch, firstLine(lastPrompt(item.lead)), project?.name ?? "", ...item.reviewers.map((r) => r.name)],
      };
    });
  return [...projects, ...threads];
}

export function GoToButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="goto-btn" aria-label="Go to: search projects and threads" title="Go to" onClick={() => setOpen(true)}>
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
          <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.9" />
          <path d="m12.6 12.6 4.4 4.4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
        </svg>
      </button>
      {open && <GoToSheet onClose={() => setOpen(false)} />}
    </>
  );
}

function GoToSheet({ onClose }: { onClose: () => void }) {
  const state = useAppState();
  const machines = useMachines();
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const rows = useMemo(() => rowsOf(state, machines?.here ?? null), [state, machines?.here]);
  const many = new Set(rows.map((r) => r.machine).filter(Boolean)).size > 1;
  const typed = query.trim() !== "";

  const ranked = rank(query, rows);
  const projects = ranked.filter((r) => r.kind === "project").slice(0, typed ? FOUND_PROJECTS : EMPTY_PROJECTS);
  const threads = ranked.filter((r) => r.kind === "thread");
  const shownThreads = typed
    ? threads.slice(0, FOUND_THREADS)
    : threads.filter((t, i) => t.needsYou || t.isNew || i < EMPTY_THREADS);
  const groups: [string, Row[]][] = typed
    ? [
        ["Projects", projects],
        ["Threads", shownThreads],
      ]
    : [
        ["Threads", shownThreads],
        ["Projects", projects],
      ];

  const go = (r: Row, close: () => void) => {
    close();
    if (r.kind === "thread") return selectAgent(r.agent);
    // A project opens on the list with its threads showing.
    setSidebarPrefs((s) => openOnPick(s, r.project.id));
    setState({ selectedProject: r.project.id });
    requestAnimationFrame(() =>
      document.querySelector(".column-sidebar .project-row.is-selected")?.scrollIntoView({ block: "start", behavior: "smooth" }),
    );
  };

  return (
    <Sheet
      label="Go to"
      focus={input}
      onClose={onClose}
      title={
        <input
          ref={input}
          className="goto-input"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search projects and threads"
          aria-label="Search projects and threads"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
        />
      }
    >
      {(close) => (
        <div className="goto">
          {groups.every(([, g]) => !g.length) && <p className="goto-empty">{typed ? `Nothing matches “${query.trim()}”.` : "No projects or threads yet."}</p>}
          {groups.map(([title, g]) =>
            g.length ? (
              <section key={title} className="goto-group" aria-label={title}>
                <h2 className="goto-head">{title}</h2>
                {g.map((r) => (
                  <GoToRow key={r.kind === "thread" ? r.agent.id : r.project.id} row={r} label={goToLabel(r, many)} onPick={() => go(r, close)} />
                ))}
              </section>
            ) : null,
          )}
        </div>
      )}
    </Sheet>
  );
}

function GoToRow({ row, label, onPick }: { row: Row; label: string; onPick: () => void }) {
  const tone = row.needsYou ? " is-needs" : row.isNew ? " is-new" : "";
  return (
    <button
      type="button"
      className="goto-row"
      // phone.tsx opens the thread a tapped `[data-agent]` row picks.
      data-agent={row.kind === "thread" ? row.agent.id : undefined}
      onClick={onPick}
    >
      <span className="goto-icon" aria-hidden>
        {row.kind === "project" ? <ProjectIcon project={row.project} size={22} /> : <AgentDot agent={row.agent} label={threadLabel(row.agent)} />}
      </span>
      <span className="goto-text">
        <span className="goto-name">{row.name}</span>
        {row.kind === "thread" && row.sub && <span className="goto-sub">{row.sub}</span>}
      </span>
      {label && <span className={`goto-label${tone}`}>{label}</span>}
    </button>
  );
}

/** "Next needing you ›" in an open thread's header, when another thread
 *  waits on you. */
export function NextNeedingYou() {
  const state = useAppState();
  const sel = state.selectedSession;
  const current = sel && "Agent" in sel ? sel.Agent : null;
  const next = nextWaiting(waitingAgents(state), current);
  if (!next || state.view !== "sessions") return null;
  return (
    <button
      type="button"
      className="goto-next"
      title={`Open ${next.name}, waiting on you`}
      aria-label={`Next needing you: ${next.name}`}
      onClick={() => {
        if (getState().agents[next.id]) selectAgent(next);
      }}
    >
      Next needing you <span aria-hidden>›</span>
    </button>
  );
}
