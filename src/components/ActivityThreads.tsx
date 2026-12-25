// Activity's list of threads and terminals, heaviest first: each with all it
// started (a build, a browser, a server) added up, so what's slowing the
// machine down has a name. The order holds still like the projects' below.
import { treeName } from "../nebula/copies";
import { useRef, useState } from "react";
import { bytes, percent, sessionOf, type Proc } from "../nebula/activity";
import { lastPrompt } from "../nebula/status";
import type { State } from "../nebula/store";
import { held, settle, type Margin, type Ordering } from "../nebula/calm";
import { selectAgent, ProjectDot } from "./Sidebar";
import { useFlip } from "./useFlip";
import "./activityThreads.css";

interface Props {
  state: State;
  processes: Proc[];
  sort: "cpu" | "memory";
  /** When it was read, ms: a re-render between reads doesn't count as one. */
  at: number;
  margin: Margin;
  /** This machine's name: another's threads aren't read here. */
  here: string;
  controls: (root: Proc, name: string, paused: boolean) => React.ReactNode;
}

export function ActivityThreads({ state, processes, sort, at, margin, here, controls }: Props) {
  const [looking, setLooking] = useState(false);
  const placed = useRef<{ read: string; order: Ordering }>({ read: "", order: { order: [], ahead: new Map() } });
  const box = useRef<HTMLUListElement>(null);
  useFlip(box);
  const trees = new Map<number, Proc[]>();
  for (const p of processes) {
    if (!p.sessionRoot) continue;
    const list = trees.get(p.sessionRoot) ?? [];
    list.push(p);
    trees.set(p.sessionRoot, list);
  }
  const rows = [...trees.values()].flatMap((list) => {
    const root = list.find((p) => p.pid === p.sessionRoot);
    const agent = root && sessionOf(state, root);
    const terminal = root?.terminalId ? state.terminals[root.terminalId] : null;
    const id = agent?.worktree_id ?? terminal?.worktree_id ?? root?.prewarm?.worktree;
    if (!root || !id) return [];
    const wt = state.worktrees[id];
    if (!wt) return [];
    const project = state.projects[wt.project_id];
    const name = agent?.name || terminal?.name || (root.prewarm ? "Prewarmed agent" : root.name);
    return [{
      root, project, agent, wt, name, list,
      cpu: list.reduce((sum, p) => sum + p.cpu, 0),
      memory: list.reduce((sum, p) => sum + p.memory, 0),
      paused: list.filter((p) => p.paused).length,
      top: list.reduce((a, b) => a[sort] >= b[sort] ? a : b),
    }];
  });
  const read = `${at}:${looking}`;
  if (placed.current.read !== read) {
    const { order } = placed.current;
    const values = new Map(rows.map((r) => [String(r.root.pid), r[sort]]));
    placed.current = { read, order: looking ? held(order, [...values.keys()]) : settle(order, values, margin) };
  }
  const { order } = placed.current.order;
  rows.sort((a, b) => order.indexOf(String(a.root.pid)) - order.indexOf(String(b.root.pid)));
  if (!rows.length) return null;
  return (
    <>
      <div className="act-thread act-labels"><span>Threads & terminals on {here}</span><span>Top process</span><span>CPU</span><span>Memory</span></div>
      <ul className="act-projects" ref={box} onMouseEnter={() => setLooking(true)} onMouseLeave={() => setLooking(false)}>
        {rows.map(({ root, project, agent, wt, name, cpu, memory, list, paused, top }) => {
          const prompt = agent && lastPrompt(agent);
          return (
            <li key={root.pid} data-flip={`thread:${root.pid}`} className="act-project">
              <div className="act-thread">
                <div>
                  <div className="act-identity">
                    <ProjectDot project={project} />
                    {agent ? <button className="link-btn act-pname" title={name} onClick={() => selectAgent(agent)}>{name}</button> : <span className="act-pname">{name}</span>}
                    {!!paused && <span className="act-left">{paused === list.length ? "Paused" : paused + " paused"}</span>}
                  </div>
                  <div className="act-detail" title={wt.path}>{project?.name} · {treeName(wt) || wt.path} · {agent?.kind ?? root.prewarm?.kind ?? "Terminal"} · PID {root.pid}</div>
                  {prompt && <div className="act-detail" title={prompt}>{prompt}</div>}
                </div>
                <div title={top.command}>
                  <div className="act-detail">{top.name}</div>
                  <div className="act-detail">{sort === "cpu" ? percent(top.cpu) : bytes(top.memory)} · {list.length} {list.length === 1 ? "process" : "processes"}</div>
                </div>
                <span className="act-num">{percent(cpu)}</span>
                <span className="act-num">{bytes(memory)}</span>
                <div className="act-buttons">{controls(root, name, root.paused)}</div>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
