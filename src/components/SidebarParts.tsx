// Pieces of the sidebar that stand on their own: the Recent panel, the
// update button, the status pips and the glyphs.
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { projectAgents, setState, useAppState } from "../nebula/store";
import { relativeTime } from "../nebula/status";
import type { Project } from "../nebula/types";
import { restartToUpdate, useUpdateState } from "../nebula/updates";
import { ProjectIcon, useProjectColorStyle } from "./ProjectIcon";
import { useRecentCount, useVisits } from "../nebula/recent";
import { RECENT_COUNTS, recentProjects, type RecentCount } from "../nebula/recentList";
export { MachineTag } from "./MachineTag";

/** Slides the rows of `list` from where they were to where they are now
 *  whenever `order` changes, and fades in rows that just joined, so a
 *  reorder reads as the rows moving rather than the labels swapping. Rows
 *  carry their key in `data-flip`. */
function useFlip(list: React.RefObject<HTMLElement | null>, order: string) {
  const before = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const rows = Array.from(list.current?.querySelectorAll<HTMLElement>("[data-flip]") ?? []);
    const was = before.current;
    // From the list's top, so scrolling the sidebar or a card above growing
    // between reorders doesn't read as every row having moved.
    const base = list.current?.getBoundingClientRect().top ?? 0;
    const now = new Map(rows.map((row) => [row.dataset.flip!, row.getBoundingClientRect().top - base]));
    before.current = now;
    if (was.size === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const row of rows) {
      const from = was.get(row.dataset.flip!);
      const to = now.get(row.dataset.flip!)!;
      if (from === undefined) {
        row.animate({ opacity: [0, 1], transform: ["translateY(-4px)", "none"] }, { duration: 200, easing: "ease-out" });
      } else if (from !== to) {
        row.animate({ transform: [`translateY(${from - to}px)`, "none"] }, { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" });
      }
    }
  }, [list, order]);
}

/** The last few projects you were in, this one marked among them, above
 *  the full list so switching back never takes a scroll or a search. */
export function RecentPanel({ projects, onMenu }: { projects: Project[]; onMenu: (e: React.MouseEvent, project: Project) => void }) {
  const state = useAppState();
  const visits = useVisits();
  const [count, setCount] = useRecentCount();
  const current = state.selectedProject ? state.projects[state.selectedProject] : undefined;
  const recent = useMemo(() => recentProjects(visits, projects, current, count), [visits, projects, current, count]);
  const list = useRef<HTMLUListElement>(null);
  useFlip(list, recent.map((r) => r.project.id).join(" "));
  // Only you being here isn't a list yet.
  if (recent.length < 2) return null;
  return (
    <section className="recent" aria-label="Recent projects">
      <div className="recent-head">
        <h2 title="The projects you were in last, newest first, with the one you're in highlighted.">Recent</h2>
        <select
          className="recent-count"
          value={count}
          onChange={(e) => setCount(Number(e.target.value) as RecentCount)}
          aria-label="How many recent projects to show"
          title="How many recent projects to show"
        >
          {RECENT_COUNTS.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </div>
      <ul ref={list}>
        {recent.map(({ project, at, here }) => {
          const agents = projectAgents(state, project.id);
          const needs = agents.filter((a) => a.status === "needs_feedback").length;
          const running = agents.filter((a) => a.status === "running").length;
          return (
            <li key={project.id} data-flip={project.id}>
              <button
                className={`recent-row${here ? " is-selected" : ""}`}
                aria-current={here ? "page" : undefined}
                onClick={() => setState({ selectedProject: project.id })}
                onContextMenu={(e) => onMenu(e, project)}
                title={here ? `${project.name}\n${project.repo_path}\nYou're here` : `${project.name}\n${project.repo_path}\nLast opened: ${relativeTime(at)}`}
              >
                <ProjectIcon project={project} />
                <span className="project-name">{project.name}</span>
                <span className="project-meta">
                  <StatusPips needs={needs} running={running} />
                  <span className="recent-age">{here ? "here" : relativeTime(at)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Once a new version is installed: restart into it, and what's in it. */
export function UpdateReady() {
  const update = useUpdateState();
  const [open, setOpen] = useState(false);
  if (update.kind !== "ready") return null;
  return (
    <div className="update-ready">
      {open && (
        <ul className="update-notes" id="update-notes">
          {update.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <button
        className="btn btn-primary"
        onClick={() => void restartToUpdate()}
        title="Your agents keep running while the app restarts."
      >
        Restart to update to {update.version}
      </button>
      {update.notes.length > 0 && (
        <button
          className="update-whats-new"
          aria-expanded={open}
          aria-controls="update-notes"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? "Hide what's new" : "What's new"}
        </button>
      )}
    </div>
  );
}

export function GearGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden>
      <path
        d="M8 5.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8Zm5.3 3.3.9.7-1.1 2-1.1-.3a4.8 4.8 0 0 1-1.3.8l-.2 1.1H7.5l-.2-1.1a4.8 4.8 0 0 1-1.3-.8l-1.1.3-1.1-2 .9-.7a4.9 4.9 0 0 1 0-1.8l-.9-.7 1.1-2 1.1.3c.4-.3.8-.6 1.3-.8l.2-1.1h2.2l.2 1.1c.5.2.9.5 1.3.8l1.1-.3 1.1 2-.9.7a4.9 4.9 0 0 1 0 1.8Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Three columns of cards: the Dispatch board. */
export function BoardGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden>
      <path d="M2.5 2.75h3v10.5h-3zM6.5 2.75h3v6.5h-3zM10.5 2.75h3v8.5h-3z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

/** A checklist: Dispatch's to-do list. */
export function ListGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden>
      <path d="m2 4 1.2 1.2L5.4 3M2 10l1.2 1.2L5.4 9M7.5 4.2h6.5M7.5 10.2h6.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A speech bubble: a session asking you something. */
export function AskGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      <path
        d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3 2.5v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A window with its left panel marked: hide or show a column. */
export function PanelGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M6 3v10" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

/** A small dot in the project's color, when it has one. */
export function ProjectDot({ project }: { project: Project | undefined }) {
  const style = useProjectColorStyle(project);
  return style ? <span className="project-dot" style={style} aria-hidden /> : null;
}

/** What a project's threads are doing, as one dot each: waiting on you first,
 *  then working, then finished and unread. Past five it says how many more. */
export function StatusPips({ needs, running, unseen = 0 }: { needs: number; running: number; unseen?: number }) {
  const total = needs + running + unseen;
  if (total === 0) return null;
  const dots = [
    ...Array<string>(needs).fill("needs_feedback"),
    ...Array<string>(running).fill("running"),
    ...Array<string>(unseen).fill("finished"),
  ];
  const label = [needs && `${needs} waiting on you`, running && `${running} in progress`, unseen && `${unseen} finished, unread`]
    .filter(Boolean)
    .join(", ");
  return (
    <span className="pips" title={label}>
      <span className="sr-only">{label}</span>
      {dots.slice(0, 5).map((tone, i) => (
        <span key={i} className={`pip pip-${tone}`} aria-hidden />
      ))}
      {total > 5 && (
        <span className="pip-more" aria-hidden>
          +{total - 5}
        </span>
      )}
    </span>
  );
}
