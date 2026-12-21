// The river sidebar's own controls: the buttons on a project's row (new
// task, pin). The By project / By status switch and the rail of project icons
// ⌘B used to shrink it to are the app rail's Threads and Inbox now (AppRail.tsx).
import { oneEach } from "../nebula/itemsNow";
import { projectAgents, projectWorktrees, useAppState } from "../nebula/store";
import { openThreads } from "../nebula/threadsNav";
import type { Project } from "../nebula/types";
import { togglePinned, useSidebarPrefs } from "../nebula/sidebarLayout";

/** The main checkout of a project, where a new task starts by default. */
function mainWorktree(state: ReturnType<typeof useAppState>, projectId: string): string | undefined {
  const wts = projectWorktrees(state, projectId);
  return (wts.find((w) => w.is_main) ?? wts[0])?.id;
}

/** On a project's row, shown on hover: its threads in progress on the
 *  Threads page (the hover hides the row's dots, which do that otherwise),
 *  start a task there without opening it first, and pin it (kept open beside
 *  the one you're in, and under Pinned). */
export function RiverActions({ project, onNewTask }: { project: Project; onNewTask: (worktree?: string) => void }) {
  const state = useAppState();
  const { pinned } = useSidebarPrefs();
  const on = pinned.includes(project.id);
  const working = oneEach(state, projectAgents(state, project.id)).filter((a) => a.status === "running").length;
  return (
    <span className="river-actions">
      {working > 0 && (
        <button
          className="river-working"
          aria-label={`${working} working in ${project.name}`}
          title={`${working} in progress in ${project.name}: see them on the Threads page`}
          onClick={() => openThreads({ tab: "working", project: project.id })}
        >
          {working > 99 ? "99+" : working}<span> working</span>
        </button>
      )}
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

function PinGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      <path d="M6 2.5h4l-.5 4 2.5 2.5H4l2.5-2.5zM8 9v4.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
