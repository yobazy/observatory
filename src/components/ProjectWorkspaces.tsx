// The same project may appear on several machines. Nest all of its workspaces
// under the one row the user sees, respecting the machine switch.
import { useMemo, useState, type ReactNode } from "react";
import { onMachine } from "../nebula/remote";
import { itemsIn } from "../nebula/itemsNow";
import { listedProject, projectAgents, machineFilterOf, useAppState } from "../nebula/store";
import { progress, projectOf, type Workspace } from "../nebula/workspaces";
import { openWorkspace, toggleWorkspaceActive, useShownWorkspace, useWorkspaces } from "../nebula/workspaceStore";
import { nextLine } from "../nebula/workspacePlan";
import { turnNow, useTurnClock } from "../nebula/workspaceRun";
import { useStandings } from "../nebula/standingNow";
import { Fold } from "./Fold";
import { Group } from "./Group";
import { ContextMenu } from "./Menu";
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

/** Whose turn it is in a workspace, and the step: "Your turn · Try it". */
export function NextStep({ ws }: { ws: Workspace }) {
  const state = useAppState();
  const next = nextLine(ws, turnNow(state, ws).turn);
  if (!next) return null;
  return (
    <span className="ws-next" title={next.text}>
      <span className={next.you ? "is-yours" : undefined}>{next.who}</span> · {next.text}
    </span>
  );
}

/** A workspace's right-click menu, in the sidebar's lists. */
export function useWorkspaceMenu() {
  const [at, setAt] = useState<{ id: string; x: number; y: number; anchor: Element } | null>(null);
  const ws = useWorkspaces().find((w) => w.id === at?.id);
  const menu = at && ws && (
    <ContextMenu
      items={[
        { label: "Open", run: () => openWorkspace(ws.id) },
        { label: ws.active === undefined ? "Mark active" : "Clear active mark", run: () => void toggleWorkspaceActive(ws.id) },
      ]}
      x={at.x}
      y={at.y}
      anchor={at.anchor}
      label={ws.name}
      onClose={() => setAt(null)}
    />
  );
  /** On a row: ⇧-click marks it active or clears that, as on a thread's. */
  const row = (id: string) => ({
    onClick: (e: { shiftKey: boolean; metaKey: boolean }) => (e.shiftKey && !e.metaKey ? void toggleWorkspaceActive(id) : openWorkspace(id)),
    onContextMenu: (e: { preventDefault: () => void; clientX: number; clientY: number; currentTarget: Element }) => {
      e.preventDefault();
      setAt({ id, x: e.clientX, y: e.clientY, anchor: e.currentTarget });
    },
  });
  return { menu, row };
}

/** Direct access to the plan without taking any thread out of its branch. */
export function ProjectWorkspaces({ project, items }: { project: string; items: Workspace[] }) {
  const shown = useShownWorkspace();
  const { view } = useAppState();
  const { menu, row } = useWorkspaceMenu();
  useStandings();
  useTurnClock();
  const selected = view === "workspace" ? shown : null;
  return (
    <nav className="ws-side" aria-label="Workspaces">
      <Group id={`sidebar.workspaces.${project}`} items={items} limit={3} reveal={items.findIndex((w) => w.id === selected)}>
        {(rows) => rows.map((w) => {
          const { done, all } = progress(w.plan);
          return (
            <button type="button" key={w.id} aria-current={selected === w.id ? "page" : undefined}
              title={w.name} {...row(w.id)}>
              <WorkspaceGlyph />
              <span className="ws-pick-name">{w.name}</span>
              {w.machine && <small>{w.machine}</small>}
              {all > 0 && <small>{done}/{all}</small>}
              <NextStep ws={w} />
            </button>
          );
        })}
      </Group>
      {menu}
    </nav>
  );
}

// On Home the project tree is for navigation. Looking for a thread,
// filtering the list or entering a conversation restores the full tree.
export function HomeThreads({ project, compact, children }: { project: string; compact: boolean; children: ReactNode }) {
  const s = useAppState();
  const [open, setOpen] = useState(false);
  if (!compact) return children;
  const count = itemsIn(s, projectAgents(s, project)).length;
  if (!count) return children;
  return <>
    <button className="ws-thread-toggle" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span aria-hidden className="group-chev">▸</span>
      {count} {count === 1 ? "thread" : "threads"}
    </button>
    <Fold open={open}>{children}</Fold>
  </>;
}
