import { treeName } from "../nebula/copies";
import { itemsIn } from "../nebula/itemsNow";
import { useEffect, useState } from "react";
import { projectOfWorktree, setState, threadAgents, urgency, useAppState, type State } from "../nebula/store";
import { labelTone, threadLabel, useStandings } from "../nebula/standingNow";
import { gridOf, neighbour, resizeSplit, type Arrangement, type Dir } from "../nebula/splits";
import type { Agent } from "../nebula/types";
import { AgentDot } from "./StatusDot";
import { Canvas } from "./Canvas";
import { ThreadTerm } from "./ThreadTerm";

export const GRID_MAX = 4;

/** The tasks the grid shows: the open one first, then the selected
 *  project's others by urgency (waiting, working, unread), up to four. */
export function gridAgents(s: State): Agent[] {
  const sel = s.selectedSession;
  const current = sel && "Agent" in sel ? s.agents[sel.Agent] : undefined;
  const inProject = (a: Agent) => s.worktrees[a.worktree_id]?.project_id === s.selectedProject;
  // One card per piece of work (S161): the thread in it that's at work.
  const rest = itemsIn(s, threadAgents(s).filter((a) => !a.archived && inProject(a)))
    .filter((i) => !i.threads.some((t) => t.id === current?.id))
    .map((i) => i.speaks)
    .sort((a, b) => urgency(a) - urgency(b) || b.status_changed_at - a.status_changed_at);
  const first = current && !current.archived && inProject(current) ? [current] : [];
  return [...first, ...rest].slice(0, GRID_MAX);
}

const select = (id: string) => setState({ selectedSession: { Agent: id } });
const agentOf = (cardId: string) => cardId.slice("grid:".length);

/** Up to four agents' terminals at once, as cards in a square (splits.ts).
 *  Each is its own attachment; typing goes to the card you clicked, which
 *  opens its thread. */
export function GridView({ onExit: leave, onMap }: { onExit: () => void; onMap: () => void }) {
  const state = useAppState();
  const ids = gridAgents(state).map((a) => a.id);
  // Keep the cards in place while they exist, so a status change doesn't
  // reshuffle what you're watching; new ones fill free slots.
  const [order, setOrder] = useState<string[]>(ids);
  const key = ids.join(",");
  useEffect(() => {
    setOrder((prev) => {
      const kept = prev.filter((id) => ids.includes(id));
      const added = ids.filter((id) => !kept.includes(id));
      return [...kept, ...added].slice(0, GRID_MAX);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const agents = order.map((id) => state.agents[id]).filter((a): a is Agent => !!a);
  // Resized gutters, for as long as the same number of cards shows.
  const [sizes, setSizes] = useState<{ n: number; ratios: Record<string, number> }>({ n: 0, ratios: {} });
  const ratios = sizes.n === agents.length ? sizes.ratios : {};
  const sel = state.selectedSession;
  const selId = sel && "Agent" in sel ? sel.Agent : null;
  let arr: Arrangement | null = gridOf(agents.map((a) => a.id));
  if (arr) {
    for (const [path, r] of Object.entries(ratios)) arr = resizeSplit(arr, path, r);
    if (selId && agents.some((a) => a.id === selId)) arr = { ...arr, focus: `grid:${selId}` };
  }
  const move = (dir: Dir) => {
    const next = arr && neighbour(arr, arr.focus, dir);
    if (next) select(agentOf(next));
    return next;
  };

  return (
    <section className="grid-view" aria-label="Task grid">
      <header className="pane-head top-band grid-head" data-tauri-drag-region>
        <div className="pane-title" data-tauri-drag-region>
          <h2 className="pane-name">Grid</h2>
          <span className="pane-meta">
            <span>
              {agents.length} of the project's tasks, the most urgent first. Click a card to type into it.
            </span>
          </span>
        </div>
        <div className="pane-actions">
          <button className="btn" onClick={onMap} title="Every agent as a star (⇧⌘G)">
            Map
          </button>
          <button className="btn" onClick={leave} title="Back to one terminal (⌘G)">
            Single view
          </button>
        </div>
      </header>
      {!arr ? (
        <div className="pane-empty">
          <p>No tasks in this project to watch.</p>
        </div>
      ) : (
        <Canvas
          arr={arr}
          // All of them at any width, as the grid always was: one at a time
          // would leave no way to the others.
          narrow={false}
          label="Task grid"
          body={(card, focused) => {
            const a = state.agents[agentOf(card.id)];
            return a ? <ThreadTerm agent={a} focused={focused} onFocus={() => select(a.id)} /> : null;
          }}
          title={(card) => <GridTitle agent={state.agents[agentOf(card.id)]} />}
          onFocus={(id) => select(agentOf(id))}
          onResize={(path, r) => setSizes({ n: agents.length, ratios: { ...ratios, [path]: r } })}
          onMove={move}
        />
      )}
    </section>
  );
}

function GridTitle({ agent }: { agent: Agent | undefined }) {
  useStandings();
  const state = useAppState();
  if (!agent) return null;
  const project = projectOfWorktree(state, agent.worktree_id);
  const wt = state.worktrees[agent.worktree_id];
  return (
    <>
      <AgentDot agent={agent} />
      <span className="card-thread-name">{agent.name}</span>
      <span className="card-where">
        {project?.name}
        {wt && !wt.is_main ? ` · ${treeName(wt)}` : ""}
      </span>
      <span className={`pill pill-${labelTone(agent)}`}>{threadLabel(agent)}</span>
    </>
  );
}
