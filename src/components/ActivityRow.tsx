// A line in a machine's list on the Activity page: a thread, a project's own
// processes or an app, and what it takes. Opened, the processes in it, each
// with its own controls.
import { treeName } from "../nebula/copies";
import { useState } from "react";
import { bytes, leftRunning, percent, uptime, type Proc } from "../nebula/activity";
import { shareText, type LoadRow, type Sort } from "../nebula/activityLoad";
import { openDevServer } from "../nebula/browser";
import type { Machine } from "../nebula/machineLoadWatch";
import { whereOpened } from "../nebula/runs";
import { useAppState } from "../nebula/store";
import type { Controls } from "./ActivityMachine";
import { Fold } from "./Fold";
import { selectAgent } from "./selectAgent";

/** Too small to list by default: an idle shell, a helper. */
const small = (p: Proc) => !p.paused && p.cpu < 0.5 && p.memory < 30 * 1024 ** 2 && !p.ports.length;

const cpuText = (cpu: number, cores: number | null) => (cores ? shareText(cpu / cores) : percent(cpu));

interface Props {
  row: LoadRow;
  machine: Machine;
  sort: Sort;
  /** All the machine has of what's sorted by. */
  all: number;
  /** Percent of one core in all its cores; null when it didn't say. */
  cores: number | null;
  open: boolean;
  hot: boolean;
  toggle: () => void;
  onHot: (key: string | null) => void;
  controls: Controls;
}

export function ActivityRow({ row, machine, sort, all, cores, open, hot, toggle, onHot, controls }: Props) {
  const state = useAppState();
  const agent = row.agentId ? state.agents[row.agentId] : undefined;
  const project = row.projectId ? state.projects[row.projectId] : undefined;
  const worktree = row.worktreeId ? state.worktrees[row.worktreeId] : undefined;
  const { root } = row;
  const share = row[sort] / all;
  const paused = row.procs.filter((p) => p.paused).length;
  const left = row.kind === "project" && row.procs.some((p) => leftRunning(state, p, machine));
  const ports = [...new Set(row.procs.flatMap((p) => p.ports))].sort((a, b) => a - b);
  const where = row.kind === "session" ? project?.name : row.kind === "project" ? "outside threads" : row.count > 1 ? `${row.count} processes` : "";
  const portLink = (port: number) => {
    const url = `http://localhost:${port}`;
    return (
      <button key={port} className="link-btn lo-port" title={`Open port ${port}`} onClick={() => openDevServer(row.projectId ? whereOpened(url, row.projectId) : url, row.agentId)}>
        :{port}
      </button>
    );
  };
  return (
    <li data-flip={row.key} className={`lo-item${open ? " is-open" : ""}${hot ? " is-hot" : ""}`} onMouseEnter={() => onHot(row.key)}>
      <div className="lo-row">
        {row.procs.length ? (
          <button className="lo-chev" onClick={toggle} aria-expanded={open} aria-label={`${row.name}: ${row.count} ${row.count === 1 ? "process" : "processes"}`} title={open ? "Hide its processes" : "Show its processes"}>
            {open ? "▾" : "▸"}
          </button>
        ) : (
          <span />
        )}
        <div className="lo-what">
          <i className={`lo-dot is-${row.kind}`} aria-hidden />
          {agent ? (
            <button className="lo-name" onClick={() => selectAgent(agent)} title={`Open ${row.name}${worktree ? `, on ${treeName(worktree) || worktree.path}` : ""}`}>
              {row.name}
            </button>
          ) : (
            <span className="lo-name" title={row.name}>{row.name}</span>
          )}
          {where && <span className="lo-where">{where}</span>}
          {!!paused && <span className="lo-tag">{paused === row.procs.length ? "Paused" : `${paused} paused`}</span>}
          {left && <span className="lo-tag" title="Running here while no thread or terminal in this project is: likely a dev server or test browser left behind">Left running</span>}
          {ports.slice(0, 2).map(portLink)}
        </div>
        <div className={`lo-mid${root ? " has-controls" : ""}${root?.paused ? " is-paused" : ""}`}>
          <span className="lo-meter" aria-hidden>
            <span className={`is-${row.kind}`} style={{ transform: `scaleX(${Math.min(1, Math.max(0.01, share))})` }} />
          </span>
          {root && <SessionButtons root={root} name={row.name} controls={controls} />}
        </div>
        <span className={sort === "cpu" ? "lo-num is-on" : "lo-num"} title={`${(row.cpu / 100).toFixed(1)} cores`}>
          {cpuText(row.cpu, cores)}
        </span>
        <span className={sort === "memory" ? "lo-num is-on" : "lo-num"}>{bytes(row.memory)}</span>
      </div>
      {row.procs.length > 0 && (
        <Fold open={open}>
          <Processes row={row} sort={sort} cores={cores} controls={controls} />
        </Fold>
      )}
    </li>
  );
}

function SessionButtons({ root, name, controls }: { root: Proc; name: string; controls: Controls }) {
  return (
    <span className="lo-buttons">
      <button
        className="btn btn-sm"
        disabled={controls.busy(root)}
        title={root.paused ? "Let it and all it started go on" : "Hold it and all it started where they are. Their memory stays in use."}
        onClick={() => controls.pause(root, root.paused, true)}
      >
        {root.paused ? "Resume" : "Pause"}
      </button>
      <button className="btn btn-sm" disabled={controls.busy(root)} title={`Ask ${name} and all it started to quit`} onClick={() => controls.stop(root, false, name)}>
        Stop
      </button>
    </span>
  );
}

/** What's in a row, heaviest first: a name and its command, and what each takes. */
function Processes({ row, sort, cores, controls }: { row: LoadRow; sort: Sort; cores: number | null; controls: Controls }) {
  const [every, setEvery] = useState(false);
  const little = row.procs.filter(small);
  const shown = (every ? [...row.procs] : row.procs.filter((p) => !small(p))).sort((a, b) => b[sort] - a[sort]);
  return (
    <div className="lo-procs">
      <ul>
        {shown.map((p) => (
          <li key={p.pid} className="lo-proc">
            <span className="lo-cmd" title={`${p.command}\nPID ${p.pid}, running for ${uptime(p.elapsed)}`}>
              <b>{p.name}</b> {p.command}
            </span>
            {p.paused && <span className="lo-tag">Paused</span>}
            <span className={`lo-buttons${p.paused ? " is-paused" : ""}`}>
              <button className="btn btn-sm" disabled={controls.busy(p)} onClick={() => controls.pause(p, p.paused, false)}>
                {p.paused ? "Resume" : "Pause"}
              </button>
              <button className="btn btn-sm" disabled={controls.busy(p)} onClick={() => controls.stop(p, false)} title={`Ask ${p.name} to quit`}>
                Stop
              </button>
              <button className="btn btn-sm" disabled={controls.busy(p)} onClick={() => controls.stop(p, true)} title={`End ${p.name} at once, without letting it save`}>
                Force quit
              </button>
            </span>
            <span className="lo-num">{cpuText(p.cpu, cores)}</span>
            <span className="lo-num">{bytes(p.memory)}</span>
          </li>
        ))}
      </ul>
      {little.length > 0 && (
        <button className="link-btn lo-more" onClick={() => setEvery((e) => !e)} title="Idle shells and helpers, using next to nothing">
          {every ? "Hide the small ones" : `${little.length} small ${little.length === 1 ? "process" : "processes"}`}
        </button>
      )}
    </div>
  );
}
