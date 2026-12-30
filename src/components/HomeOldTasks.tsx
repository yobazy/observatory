// Tasks from the old Task board whose project isn't here (oldTasksStore.ts):
// where each goes is asked on Home until you say.
import { byName } from "../nebula/byName";
import { useState } from "react";
import { leaveTask, moveTaskTo, useHomelessTasks } from "../nebula/oldTasksStore";
import type { SharedTask } from "../nebula/sharedTasks";
import { useAppState } from "../nebula/store";
import { takesWorkspaces } from "../nebula/workspaceStore";
import "./workspaces.css";

export function HomeOldTasks() {
  const tasks = useHomelessTasks();
  if (!tasks.length) return null;
  return (
    <section className="ws-old" aria-labelledby="home-old-tasks">
      <h3 id="home-old-tasks">{tasks.length === 1 ? "A task needs a project" : `${tasks.length} tasks need a project`}</h3>
      <p className="ws-none">The Task board's tasks are workspaces under their projects now. Choose a project for {tasks.length === 1 ? "this one" : "each of these"}, or leave it out.</p>
      <ul className="ws-old-tasks">
        {tasks.map((t) => (
          <OldTask key={t.id} task={t} />
        ))}
      </ul>
    </section>
  );
}

function OldTask({ task }: { task: SharedTask }) {
  const s = useAppState();
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState(false);
  const projects = byName(Object.values(s.projects).filter(takesWorkspaces));
  const project = projects.find((p) => p.id === at);
  const done = task.steps.filter((x) => x.done).length;
  return (
    <li>
      <span className="ws-old-name">
        {task.title}
        <small>
          {task.project ? "" : "Personal · "}
          {done} of {task.steps.length} done
        </small>
      </span>
      <select className="setting-input" aria-label={`Project for “${task.title}”`} value={at} onChange={(e) => setAt(e.target.value)}>
        <option value="">Choose a project</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {s.machineOf[p.id] ? `${p.name} on ${s.machineOf[p.id]}` : p.name}
          </option>
        ))}
      </select>
      <button type="button" className="btn btn-sm" disabled={!project || busy} onClick={() => project && (setBusy(true), void moveTaskTo(task, project).finally(() => setBusy(false)))}>
        Move
      </button>
      <button type="button" className="link-btn link-quiet" onClick={() => leaveTask(task)}>
        Leave it out
      </button>
    </li>
  );
}
