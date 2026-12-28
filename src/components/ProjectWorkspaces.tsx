// The same project may appear on several machines. Nest all of its workspaces
// under the one row the user sees, respecting the machine switch.
import { useMemo } from "react";
import { onMachine } from "../nebula/remote";
import { listedProject, machineFilterOf, useAppState } from "../nebula/store";
import { progress, projectOf, type Workspace } from "../nebula/workspaces";
import { openWorkspace, useShownWorkspace, useWorkspaces } from "../nebula/workspaceStore";
import { Group } from "./Group";
import { WorkspaceGlyph } from "./WorkspaceBar";

export function useProjectWorkspaces() {
  const state = useAppState();
  const list = useWorkspaces();
  const filter = machineFilterOf(state);
  return useMemo(() => {
    const under = new Map<string, Workspace[]>();
    for (const w of list) {
      if (!onMachine(filter, w.machine)) continue;
      const project = projectOf(state, w);
      if (!project) continue;
      const id = listedProject(state, project.id);
      const items = under.get(id);
      if (items) items.push(w);
      else under.set(id, [w]);
    }
    return under;
  }, [state.projects, state.machineOf, state.repoOf, filter, list]);
}

/** Direct access to the plan without taking any thread out of its branch. */
export function ProjectWorkspaces({ project, items }: { project: string; items: Workspace[] }) {
  const shown = useShownWorkspace();
  const { view } = useAppState();
  const selected = view === "workspace" ? shown : null;
  return (
    <nav className="ws-side" aria-label="Workspaces">
      <Group id={`sidebar.workspaces.${project}`} items={items} limit={3} reveal={items.findIndex((w) => w.id === selected)}>
        {(rows) => rows.map((w) => {
          const { done, all, next } = progress(w.plan);
          return (
            <button type="button" key={w.id} aria-current={selected === w.id ? "page" : undefined}
              title={next ? `${w.name} · Next: ${next.text}` : w.name} onClick={() => openWorkspace(w.id)}>
              <WorkspaceGlyph />
              <span className="ws-pick-name">{w.name}</span>
              {w.machine && <small>{w.machine}</small>}
              {all > 0 && <small>{done}/{all}</small>}
            </button>
          );
        })}
      </Group>
    </nav>
  );
}
