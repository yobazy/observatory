// The task board (S173), beside Stages' branches: each task as a card in the
// column of its next step, an agent's or yours, and My Tasks with only the
// steps waiting on you.
import { useRef, useState } from "react";
import { byName } from "../nebula/byName";
import { current, lane, lanes, owners, type SharedTask } from "../nebula/sharedTasks";
import { isAssistant } from "../nebula/assistant";
import { isChats } from "../nebula/chats";
import { heldNow, useHeldClock, useSharedTasks } from "../nebula/sharedTaskStore";
import { listedProject, setState, useAppState } from "../nebula/store";
import { threadLabel, useStandings } from "../nebula/standingNow";
import { useOverlayKeys } from "./Overlay";
import { SharedTaskDialog } from "./SharedTaskDialog";
import { useFlip } from "./useFlip";
import "../sharedBoard.css";

export function SharedBoard({ mine }: { mine: boolean }) {
  const state = useAppState();
  useStandings();
  const { tasks } = useSharedTasks();
  useHeldClock();
  const [project, filter] = useState("");
  const [open, show] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const board = useRef<HTMLDivElement>(null);
  useOverlayKeys(heading);
  useFlip(board, { enter: true, scope: (mine ? "mine " : "") + project });
  const projects = Object.values(state.projects).filter(p => listedProject(state, p.id) === p.id && !isAssistant(p) && !isChats(p));
  const name = (id: string) => !id ? "Personal" : state.projects[id]?.name ?? "Unavailable project";
  const visible = tasks.filter(t => !project || project === (t.project || "personal"));
  const why = new Map(visible.map(t => [t.id, heldNow(state, t)]));
  const at = (t: SharedTask) => lane(t, !!why.get(t.id));
  const waiting = visible.filter(t => at(t) === "needs");
  const selected = tasks.find(t => t.id === open);

  function card(t: SharedTask) {
    const i = current(t);
    const step = t.steps[i];
    const agent = step?.thread ? state.agents[step.thread] : null;
    const done = i < 0 ? t.steps.length : i;
    return <li key={t.id} className="st-card" data-flip={t.id}>
      <button className="st-open" onClick={() => show(t.id)}>
        <span className="sb-meta">{name(t.project)} · {done}/{t.steps.length} complete</span>
        <strong>{t.title}</strong>
        <span className="sb-track" aria-hidden>{t.steps.map((s, j) =>
          <i key={j} className={s.done ? "complete" : j === i ? "current" : ""} />)}</span>
        {step && <>
          <span className="sb-owner">{t.later ? "Later · " : ""}{owners[step.owner]}</span>
          <span>{step.text}</span>
          {(agent || why.get(t.id)) && <span className="sb-meta">{agent && agent.name + " · "}{why.get(t.id) ?? (agent && threadLabel(agent))}</span>}
        </>}
      </button>
    </li>;
  }

  return <section className="usage stages shared-board" aria-label="Shared tasks">
    <header className="usage-head top-band" data-tauri-drag-region>
      <div>
        <h1 ref={heading} tabIndex={-1}>{mine ? "My Tasks" : "Task board"}</h1>
        <p className="usage-sub">{waiting.length} {waiting.length === 1 ? "needs" : "need"} you · {visible.length} total</p>
      </div>
      <div className="usage-controls">
        <button className="btn btn-sm" onClick={() => setState({ stagePage: "branches" })}>Branches</button>
        <button className="btn btn-sm" onClick={() => setState({ stagePage: mine ? "tasks" : "mine" })}>
          {mine ? "Task board" : "My Tasks (" + waiting.length + ")"}
        </button>
        <select value={project} onChange={e => filter(e.target.value)} aria-label="Filter tasks by project">
          <option value="">Every project</option><option value="personal">Personal</option>
          {byName(projects).map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
        </select>
        <button className="btn btn-primary" onClick={() => show("new")}>Add task</button>
        <button className="btn btn-sm" onClick={() => setState({ view: "sessions" })}>Done</button>
      </div>
    </header>
    <div className="sb-body" ref={board}>{mine ? <ul className="sb-mine is-needs">
      {waiting.length ? waiting.map(card) : <li>No steps waiting for you here.</li>}
    </ul> : <div className="st-board">
      {Object.entries(lanes).map(([id, label]) => {
        const rows = visible.filter(t => at(t) === id);
        return <section key={id} className={"st-col is-" + id} aria-label={label}>
          <h2 className="st-col-head"><span className="st-col-name">{label}</span><span className="st-count">{rows.length}</span></h2>
          <ul className="st-cards">{rows.map(card)}
            {id === "backlog" && <li><button className="link-btn" onClick={() => show("new")}>+ Add task</button></li>}
          </ul>
        </section>;
      })}
    </div>}</div>
    {(open === "new" || selected) && <SharedTaskDialog key={open} task={selected} projects={projects}
      initial={project === "personal" ? "" : project || projects.find(p => p.id === state.selectedProject)?.id || projects[0]?.id || ""}
      close={() => show(null)} />}
  </section>;
}
