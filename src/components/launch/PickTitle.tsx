// New task's title where the project is picked in it: every project, then
// making one (S202), for a task or a chat whose project isn't there yet. What's
// typed stays in the box meanwhile.
import { byName } from "../../nebula/byName";
import type { Project } from "../../nebula/types";
import { useWorkspaces } from "../../nebula/workspaceStore";
import { addProjectFor } from "../AddProjectDialog";
import { WorkspaceGlyph } from "../WorkspaceBar";

const CREATE = "+create";
const CLONE = "+clone";

/** The dialog's title: the project, picked in it with `pick`, and the
 *  workspace the thread joins when it's started for one, on its machine. */
export function LaunchTitle({ pick, workspace, machine, ...p }: PickProps & { pick: boolean; workspace?: string; machine: string | null }) {
  const into = useWorkspaces().find((w) => w.id === workspace && w.machine === machine);
  return (
    <>
      {pick ? <PickTitle {...p} /> : <h2 id="launch-title">New task in {p.project.name}</h2>}
      {into && (
        <p className="launch-into">
          <WorkspaceGlyph />
          Joins the workspace <strong>{into.name}</strong>
        </p>
      )}
    </>
  );
}

type PickProps = { project: Project; projects: Project[]; busy: boolean; onPick: (id: string, made?: boolean) => void };

function PickTitle({ project, projects, busy, onPick }: PickProps) {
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
