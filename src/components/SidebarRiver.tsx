// The river sidebar's own controls: the By project / By status switch, the
// buttons on a project's row (new task, keep open), and the rail of icons
// ⌘B shrinks it to, whose icons fly a project's tasks out on hover.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { projectAgents, projectWorktrees, setState, sortedProjects, useAppState, waitingAgents } from "../nebula/store";
import type { AgentStatus, Project } from "../nebula/types";
import { setSidebarPrefs, togglePinned, useSidebarPrefs, type GroupBy } from "../nebula/sidebarLayout";
import { ProjectIcon } from "./ProjectIcon";
import { Sessions } from "./Sessions";
import { StatusLanes } from "./SidebarLanes";
import { AskGlyph, PanelGlyph } from "./SidebarParts";

export function GroupToggle() {
  const { groupBy } = useSidebarPrefs();
  const pick = (g: GroupBy) => setSidebarPrefs({ groupBy: g });
  return (
    <div className="group-toggle" role="radiogroup" aria-label="Group the sidebar" title="Group by project, or by what needs you (⇧⌘S)">
      {(["project", "status"] as const).map((g) => (
        <button key={g} role="radio" aria-checked={groupBy === g} className={groupBy === g ? "is-on" : undefined} onClick={() => pick(g)}>
          {g === "project" ? "By project" : "By status"}
        </button>
      ))}
    </div>
  );
}

/** The main checkout of a project, where a new task starts by default. */
function mainWorktree(state: ReturnType<typeof useAppState>, projectId: string): string | undefined {
  const wts = projectWorktrees(state, projectId);
  return (wts.find((w) => w.is_main) ?? wts[0])?.id;
}

/** On a project's row, shown on hover: start a task there without opening
 *  it first, and pin it (kept open beside the one you're in, and under Pinned). */
export function RiverActions({ project, onNewTask }: { project: Project; onNewTask: (worktree?: string) => void }) {
  const state = useAppState();
  const { pinned } = useSidebarPrefs();
  const on = pinned.includes(project.id);
  return (
    <span className="river-actions">
      <button
        className="icon-btn river-new"
        title={`New task in ${project.name} (⌘N starts one in the project you're in)`}
        aria-label={`New task in ${project.name}`}
        onClick={() => onNewTask(mainWorktree(state, project.id))}
      >
        +
      </button>
      <button
        className={`icon-btn river-pin${on ? " is-on" : ""}`}
        aria-pressed={on}
        title={on ? "Unpin: it folds away when you leave it, and leaves Pinned" : "Pin: keep it open while you're in other projects, and list it under Pinned"}
        aria-label={on ? `Unpin ${project.name}` : `Pin ${project.name}`}
        onClick={() => togglePinned(project.id)}
      >
        <PinGlyph />
      </button>
    </span>
  );
}

const TONE: Partial<Record<AgentStatus, string>> = {
  needs_feedback: "var(--st-waiting)",
  running: "var(--st-running)",
  terminated: "var(--st-error)",
};
const ORDER: AgentStatus[] = ["needs_feedback", "terminated", "running", "finished"];

/** A ring of a project's live sessions around its icon, most urgent first;
 *  finished ones count only while unread. */
function ringStyle(state: ReturnType<typeof useAppState>, projectId: string): CSSProperties | undefined {
  const tones = projectAgents(state, projectId)
    .filter((a) => !a.archived && (a.status !== "finished" || a.unseen) && (a.status !== "terminated" || a.unseen))
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status))
    .map((a) => TONE[a.status] ?? "var(--st-done)");
  if (!tones.length) return undefined;
  const step = 360 / tones.length;
  const gap = tones.length > 1 ? 6 : 0;
  const stops = tones.map((t, i) => `${t} ${i * step}deg ${(i + 1) * step - gap}deg, transparent ${(i + 1) * step - gap}deg ${(i + 1) * step}deg`);
  return { "--ring": `conic-gradient(${stops.join(", ")})` } as CSSProperties;
}

const INBOX = "inbox";

/** The river shrunk to icons: what's waiting at the top, then each project
 *  with its ring and waiting count. Hovering one flies its tasks out over the
 *  terminal; a click opens the project too. */
export function Rail({ onExpand, onNewTask }: { onExpand: () => void; onNewTask: (worktree?: string) => void }) {
  const state = useAppState();
  const projects = sortedProjects(state);
  const waiting = waitingAgents(state);
  const [fly, setFly] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const later = (next: string | null, ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setFly(next), ms);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!fly) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setFly(null);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [fly]);
  const shown = fly && fly !== INBOX ? state.projects[fly] : undefined;
  return (
    <div className="rail-wrap" onMouseLeave={() => later(null, 260)} onMouseEnter={() => window.clearTimeout(timer.current)}>
      <nav className="rail" aria-label="Projects" data-tauri-drag-region>
        <button
          className={`rail-icon rail-inbox${fly === INBOX ? " is-hot" : ""}`}
          onMouseEnter={() => later(INBOX, fly ? 60 : 160)}
          onClick={() => setFly(fly === INBOX ? null : INBOX)}
          title="Waiting, working and finished, in every project"
          aria-label={`Every project: ${waiting.length} waiting on you`}
        >
          <AskGlyph />
          {waiting.length > 0 && <span className="rail-badge">{waiting.length}</span>}
        </button>
        <span className="rail-sep" aria-hidden />
        <div className="rail-projects">
          {projects.map((p, i) => {
            const needs = projectAgents(state, p.id).filter((a) => a.status === "needs_feedback").length;
            return (
              <button
                key={p.id}
                className={`rail-icon${p.id === state.selectedProject ? " is-current" : ""}${fly === p.id ? " is-hot" : ""}`}
                style={ringStyle(state, p.id)}
                onMouseEnter={() => later(p.id, fly ? 60 : 160)}
                onClick={() => {
                  setSidebarPrefs({ folded: null });
                  setState({ selectedProject: p.id });
                  setFly(p.id);
                }}
                title={`${p.name}${i < 9 ? ` (⌘${i + 1})` : ""}`}
                aria-label={`${p.name}${needs ? `, ${needs} waiting on you` : ""}`}
                aria-current={p.id === state.selectedProject ? "page" : undefined}
              >
                <ProjectIcon project={p} size={22} />
                {needs > 0 && <span className="rail-badge">{needs}</span>}
              </button>
            );
          })}
        </div>
        <button className="icon-btn rail-expand" onClick={onExpand} title="Show the full sidebar (⌘B)" aria-label="Show the full sidebar">
          <PanelGlyph />
        </button>
      </nav>
      {fly && (
        <aside className="rail-flyout" aria-label={shown ? `${shown.name} tasks` : "Every project"}>
          <header className="rail-flyout-head">
            {shown ? <ProjectIcon project={shown} size={18} /> : <AskGlyph />}
            <span className="rail-flyout-name">{shown ? shown.name : "Every project"}</span>
            {shown && (
              <button className="icon-btn" title={`New task in ${shown.name}`} aria-label={`New task in ${shown.name}`} onClick={() => onNewTask(mainWorktree(state, shown.id))}>
                +
              </button>
            )}
            <button className="icon-btn" onClick={onExpand} title="Keep the full sidebar open (⌘B)" aria-label="Keep the full sidebar open">
              <PanelGlyph />
            </button>
          </header>
          <div className="rail-flyout-body">
            {shown ? <Sessions compact projectId={shown.id} onNewTask={onNewTask} onHide={() => setFly(null)} /> : <StatusLanes />}
          </div>
        </aside>
      )}
    </div>
  );
}

function PinGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      <path d="M6 2.5h4l-.5 4 2.5 2.5H4l2.5-2.5zM8 9v4.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
