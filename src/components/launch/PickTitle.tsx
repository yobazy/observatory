// New task's title where the project is picked in it: every project, then
// making one (S202), for a task or a chat whose project isn't there yet. What's
// typed stays in the box meanwhile.
import { byName } from "../../nebula/byName";
import type { Project } from "../../nebula/types";
import { addProjectFor } from "../AddProjectDialog";

const CREATE = "+create";
const CLONE = "+clone";

export function PickTitle({ project, projects, busy, onPick }: { project: Project; projects: Project[]; busy: boolean; onPick: (id: string) => void }) {
  return (
    <h2 id="launch-title" className="launch-title-pick">
      New task in{" "}
      <select
        value={project.id}
        disabled={busy}
        onChange={(e) => {
          const to = e.target.value;
          if (to === CREATE || to === CLONE) addProjectFor(to === CREATE ? "create" : "clone", undefined, { onAdded: onPick });
          else onPick(to);
        }}
        aria-label="Project"
      >
        {byName(projects).map((p) => (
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
