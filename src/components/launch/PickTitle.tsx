// New task's title where the project is picked in it: every project, then
// making one (S202), for a task or a chat whose project isn't there yet. What's
// typed stays in the box meanwhile.
import { byName } from "../../nebula/byName";
import type { Project } from "../../nebula/types";
import { workspaceNow } from "../../nebula/workspaceStore";
import { addProjectFor } from "../AddProjectDialog";

/** Where it goes when that's settled: the project, and the workspace its
 *  thread joins. One on another machine than the workspace's can't join it. */
export function InTitle({ project, workspace, machine }: { project: Project; workspace?: string; machine: string | null }) {
  const ws = workspace ? workspaceNow(workspace) : undefined;
  return <h2 id="launch-title">New task in {project.name}{ws && ws.machine === machine && ` / ${ws.name}`}</h2>;
}

const CREATE = "+create";
const CLONE = "+clone";

export function PickTitle({ project, projects, busy, onPick }: { project: Project; projects: Project[]; busy: boolean; onPick: (id: string, made?: boolean) => void }) {
  // The one it's on is always there, even when the list's machine filter hides
  // it: a select without its value's option names the first one instead.
  const all = projects.some((p) => p.id === project.id) ? projects : [...projects, project];
  return (
    <h2 id="launch-title" className="launch-title-pick">
      New task in{" "}
      <select
        value={project.id}
        disabled={busy}
        onChange={(e) => {
          const to = e.target.value;
          if (to === CREATE || to === CLONE) addProjectFor(to === CREATE ? "create" : "clone", undefined, { onAdded: (id) => onPick(id, true) });
          else onPick(to);
        }}
        aria-label="Project"
      >
        {byName(all).map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
        <hr />
        <option value={CREATE}>New project…</option>
        <option value={CLONE}>Clone from URL…</option>
      </select>
    </h2>
  );
}
