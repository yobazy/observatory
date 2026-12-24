import { useState } from "react";
import { bytes, percent, sessionOf, type Proc } from "../nebula/activity";
import { lastPrompt } from "../nebula/status";
import type { State } from "../nebula/store";
import { selectAgent, ProjectDot } from "./Sidebar";

interface Props {
  state: State;
  processes: Proc[];
  sort: "cpu" | "memory";
  controls: (root: Proc, name: string, paused: boolean) => React.ReactNode;
}

export function ActivityThreads({ state, processes, sort, controls }: Props) {
  const [held, setHeld] = useState<number[] | null>(null);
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
  }).sort((a, b) => b[sort] - a[sort]);
  if (held) {
    const rank = (pid: number) => held.includes(pid) ? held.indexOf(pid) : held.length;
    rows.sort((a, b) => rank(a.root.pid) - rank(b.root.pid));
  }
  if (!rows.length) return null;
  return (
    <>
      <div className="act-thread act-labels"><span>Threads & terminals</span><span>Top process</span><span>CPU</span><span>Memory</span></div>
      <ul className="act-projects"
        onMouseEnter={() => setHeld(rows.map((r) => r.root.pid))}
        onMouseLeave={() => setHeld(null)}>
        {rows.map(({ root, project, agent, wt, name, cpu, memory, list, paused, top }) => {
          const prompt = agent && lastPrompt(agent);
          return (
            <li key={root.pid} className="act-project">
              <div className="act-thread">
                <div>
                  <div className="act-identity">
                    <ProjectDot project={project} />
                    {agent ? <button className="link-btn act-pname" title={name} onClick={() => selectAgent(agent)}>{name}</button> : <span className="act-pname">{name}</span>}
                    {!!paused && <span className="act-left">{paused === list.length ? "Paused" : paused + " paused"}</span>}
                  </div>
                  <div className="act-detail" title={wt.path}>{project?.name} · {wt.branch || wt.path} · {agent?.kind ?? root.prewarm?.kind ?? "Terminal"} · PID {root.pid}</div>
                  {prompt && <div className="act-detail" title={prompt}>{prompt}</div>}
                </div>
                <div title={top.command}>
                  <div className="act-detail">{top.name}</div>
                  <div className="act-detail">{sort === "cpu" ? percent(top.cpu) : bytes(top.memory)} · {list.length} {list.length === 1 ? "process" : "processes"}</div>
                </div>
                <span className="act-num">{percent(cpu)}</span>
                <span className="act-num">{bytes(memory)}</span>
                <div className="act-buttons">{controls(root, name, !!paused)}</div>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
