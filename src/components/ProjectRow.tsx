// A project's row in the sidebar: its icon, name and marks, and a bar with a
// segment per thread while it's shut.
import { STATUS_ORDER, useAppState } from "../nebula/store";
import { openThreads } from "../nebula/threadsNav";
import type { Agent, Project } from "../nebula/types";
import { LoadMeter } from "./Activity";
import { PriorityMark } from "./Organize";
import { ProjectIcon, useProjectColorStyle } from "./ProjectIcon";
import { LeadMark } from "./SidebarLead";
import { MachineTag, StatusPips } from "./SidebarParts";
import { SyncMark, useSyncLine } from "./SyncMark";

export function ProjectRow({
  project,
  index,
  agents,
  selected,
  live,
  hidden,
  open,
  tasksId,
  onPick,
  onMenu,
  onKeyDown,
}: {
  open?: boolean;
  /** The id of its tasks' fold, in the river. */
  tasksId?: string;
  onPick: () => void;
  project: Project;
  index: number | null;
  agents: Agent[];
  selected: boolean;
  live: boolean;
  /** Hidden from the list: a search still finds it, and says so. */
  hidden?: boolean;
  onMenu: (e: React.MouseEvent, project: Project) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
}) {
  const needs = agents.filter((a) => a.status === "needs_feedback").length;
  const unseen = agents.filter((a) => a.status === "finished" && a.unseen).length;
  const running = agents.filter((a) => a.status === "running").length;
  const ordered = [...agents].sort(
    (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status),
  );
  const summary = [
    needs && `${needs} waiting`,
    running && `${running} working`,
    unseen && `${unseen} unread`,
  ]
    .filter(Boolean)
    .join(", ");
  const colorStyle = useProjectColorStyle(project);
  const { missingProjects, prefs } = useAppState();
  const missing = !!missingProjects[project.id];
  const tags = prefs.projectTags?.[project.repo_path] ?? [];
  const synced = useSyncLine(project.repo_path);
  // Keep a distinguishing suffix visible for repositories with the same prefix.
  const parts = /^(.{10,})([a-zA-Z0-9_-]{5})$/u.exec(project.name);

  return (
    <button
      className={`project-row${selected ? " is-selected" : ""}${colorStyle ? " has-color" : ""}${missing ? " is-missing" : ""}`}
      style={colorStyle}
      onClick={onPick}
      onContextMenu={(e) => onMenu(e, project)}
      onKeyDown={onKeyDown}
      aria-expanded={open}
      aria-controls={tasksId}
      aria-keyshortcuts={[open !== undefined && "ArrowLeft ArrowRight", index !== null && "Alt+ArrowUp Alt+ArrowDown"].filter(Boolean).join(" ") || undefined}
      aria-current={selected ? "page" : undefined}
      title={
        missing
          ? `Folder not found: ${project.repo_path}`
          : `${project.name}\n${project.repo_path}${summary ? `\n${summary}` : ""}${synced ? `\n${synced}` : ""}\nRight-click for folders, a name of your own, tags, icon and color.`
      }
    >
      <span className="project-line">
        {/* Room for the chevron, which is a button of its own over it. */}
        {open !== undefined && <span className="river-chev" aria-hidden />}
        <ProjectIcon project={project} />
        <span className="project-name">
          {parts ? <><span>{parts[1]}</span><span>{parts[2]}</span></> : project.name}
        </span>
        <MachineTag id={project.id} />
        {hidden && <span className="project-hidden" title="Hidden from the list. Right-click to unhide it.">Hidden</span>}
        <PriorityMark priority={prefs.projectPriorities?.[project.repo_path]} />
        <LeadMark projectId={project.id} />
        {live && <span className="live-dot" title="Dev server running" aria-label="Dev server running" />}
        <span className="project-meta">
          <LoadMeter projectId={project.id} />
          {missing && (
            <span className="project-badge badge-missing" title="Folder not found. Right-click to locate it.">
              !
            </span>
          )}
          <SyncMark repo={project.repo_path} />
          <StatusPips needs={needs} running={running} unseen={unseen} onWorking={() => openThreads({ tab: "working", project: project.id })} />
          {running + needs + unseen === 0 && index !== null && index < 9 && (
            <kbd className="project-key">⌘{index + 1}</kbd>
          )}
        </span>
      </span>
      {tags.length > 0 && <span className="project-tags">{tags.map((t) => `#${t}`).join("  ")}</span>}
      {/* One segment per live session, ordered by urgency; an open project
          in the river shows the sessions themselves instead. */}
      {!open && <span
        className="spectrum"
        aria-label={summary || `${agents.length} sessions`}
        title={`${summary || `${agents.length} ${agents.length === 1 ? "session" : "sessions"}`}\nOne segment per session, most urgent first: coral is waiting on you, blue working, green finished and unread, grey finished, pink stopped with an error.`}
      >
        {ordered.length === 0 ? (
          <span className="spectrum-empty" />
        ) : (
          ordered.map((a) => (
            <span key={a.id} className={`seg seg-${a.status}${a.unseen ? " is-unseen" : ""}`} />
          ))
        )}
      </span>}
    </button>
  );
}
