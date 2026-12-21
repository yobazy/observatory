// "Hidden (N)" at the foot of the project list (S94): the projects hidden
// from it (hiddenProjects.ts), the last hidden first. Folded, it still shows
// a hidden project with a thread waiting on you, with its badge; open, all
// of them, each with Unhide.
import { oneEach } from "../nebula/itemsNow";
import { useState } from "react";
import { projectAgents, setState, useAppState } from "../nebula/store";
import { setProjectHidden } from "../nebula/organize";
import { openOnPick, setSidebarPrefs } from "../nebula/sidebarLayout";
import type { Project } from "../nebula/types";
import { ProjectIcon } from "./ProjectIcon";
import { StatusPips } from "./SidebarParts";
import "./hiddenProjects.css";

export function HiddenProjects({ projects, onMenu }: { projects: Project[]; onMenu: (e: React.MouseEvent, project: Project) => void }) {
  const state = useAppState();
  // Folded each time something is first hidden: it goes once nothing is.
  const [open, setOpen] = useState(false);
  const counts = (p: Project) => {
    const agents = oneEach(state, projectAgents(state, p.id));
    return {
      needs: agents.filter((a) => a.status === "needs_feedback").length,
      running: agents.filter((a) => a.status === "running").length,
      unseen: agents.filter((a) => a.status === "finished" && a.unseen).length,
    };
  };
  const rows = open ? projects : projects.filter((p) => counts(p).needs > 0);
  return (
    <section className={`hidden-projects${open ? " is-open" : ""}`} aria-label="Hidden projects">
      <button
        className="folder-head hidden-head"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title={`Projects hidden from the list and ⌘1–9. Their threads still reach the Inbox. Click to ${open ? "fold them away" : "see them and unhide one"}.`}
      >
        <span className="folder-chev" aria-hidden>▸</span>
        <span className="folder-name">Hidden ({projects.length})</span>
      </button>
      {rows.length > 0 && (
        <ul className="project-list hidden-list">
          {rows.map((p) => (
            <li key={p.id} className="hidden-row" onContextMenu={(e) => onMenu(e, p)}>
              <button
                className="hidden-open"
                onClick={() => {
                  setSidebarPrefs((s) => openOnPick(s, p.id));
                  setState({ selectedProject: p.id });
                }}
                title={`Open ${p.name}. It stays hidden from the list.`}
              >
                <ProjectIcon project={p} size={16} />
                <span className="project-name">{p.name}</span>
                <span className="project-meta">
                  <StatusPips {...counts(p)} />
                </span>
              </button>
              <button className="link-btn link-quiet" onClick={() => void setProjectHidden(p.repo_path, p.name, false)} title={`Put ${p.name} back in the list`}>
                Unhide
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
