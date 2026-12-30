// Under a thread's band while it's in a workspace: where it is (project /
// workspace), the workspace's other
// threads to switch to, and its plan, opened beside the conversation (the
// inspector) or shut to leave it alone. Fluid also offers a way home.
import { leadOf } from "../nebula/workspaceLead";
import { askWorkspace, goToThread, heldAs, newThreadIn, openWorkspace, workspaceFor } from "../nebula/workspaceStore";
import { WorkspaceTools } from "./WorkspaceTools";
import { OWN_THREAD } from "../nebula/ownThread";
import { returnHome } from "./fluidMotion";
import { setBarPlace } from "./fluidBar";
import { lowerBoard, toggleBoard, useBoardUp } from "./boardUp";
import { useFluid } from "./FluidLayout";
import { projectOfWorktree, setState, useAppState } from "../nebula/store";
import { showInList } from "./showInList";
import type { Agent } from "../nebula/types";
import { AgentDot } from "./StatusDot";
import { AgentIcon } from "./AgentIcon";
import "./workspaces.css";

export function WorkspaceBar({ agent, canRead }: { agent: Agent; canRead: boolean }) {
  const state = useAppState();
  const ws = workspaceFor(state, agent);
  const fluid = useFluid() && !OWN_THREAD;
  const up = useBoardUp();
  const back = fluid && <>
    <button type="button" className="ws-bar-name is-back" aria-label="‹ Fluid Home" title="Fluid Home (⇧⌘H)" onClick={() => returnHome(agent.id, () => setState({ view: "home" }))}>‹</button>
    {/* The keys stay in the reply you're writing, to come back to. */}
    <button type="button" className="ws-bar-name is-board" aria-pressed={up} aria-keyshortcuts="Shift+Meta+B" title="Every project and what needs you, over this thread (⇧⌘B)" onMouseDown={(e) => e.preventDefault()} onClick={toggleBoard}>Board</button>
  </>;
  const place = fluid && <div className="ws-bar-room" ref={setBarPlace} />;
  if (!ws) return back ? <nav className="ws-bar is-fluid" aria-label="Thread navigation">{back}{place}</nav> : null;
  const project = projectOfWorktree(state, agent.worktree_id);
  const here = heldAs(state, agent).id;
  // A thread's own window is for that one.
  const lead = leadOf(state, ws);
  const threads = OWN_THREAD ? [] : ws.threads.map((t) => state.agents[t]).filter((a): a is Agent => !!a && (!a.archived || a.id === here))
    .sort((a, b) => Number(b === lead) - Number(a === lead));
  return (
    <nav className={fluid ? "ws-bar is-fluid" : "ws-bar"} aria-label={`Workspace: ${ws.name}`}>
      {back}
      {project && <>
        <button type="button" className="ws-bar-name is-project" onClick={() => showInList(project.id, agent.id)} title={`In ${project.name}. Show it in the list`}><span>{project.name}</span></button>
        <span className="ws-bar-in" aria-hidden>/</span>
      </>}
      <button type="button" className="ws-bar-name" onClick={() => openWorkspace(ws.id)} title={`${ws.name}: its whole plan and every thread`}>
        <WorkspaceGlyph />
        <span>{ws.name}</span>
      </button>
      <div className="ws-bar-threads">
        {!lead && !OWN_THREAD && (
          <button type="button" className="ws-bar-thread is-start" onClick={() => askWorkspace({ kind: "lead", id: ws.id })} title="One thread to talk to about this whole workspace">
            Start lead
          </button>
        )}
        {threads.map((a) => (
          <button key={a.id} type="button" className={`ws-bar-thread${a.id === here ? " is-on" : ""}${a === lead ? " is-lead" : ""}`} aria-current={a.id === here ? "true" : undefined} title={a.name} onClick={() => (lowerBoard(), goToThread(a.id))}>
            <AgentDot agent={a} plate={<AgentIcon agent={a} size={14} />} />
            <span>{a === lead ? "Lead" : a.name}</span>
          </button>
        ))}
        {!OWN_THREAD && (
          <button type="button" className="icon-btn" onClick={() => newThreadIn(ws)} aria-label={`New thread in ${ws.name}`} title="New thread in this workspace">
            +
          </button>
        )}
      </div>
      {place}
      <WorkspaceTools ws={ws} agent={agent} canRead={canRead} />
    </nav>
  );
}

/** Two pages, one behind the other: a workspace. */
export function WorkspaceGlyph() {
  return (
    <svg className="ws-glyph" width="14" height="14" viewBox="0 0 16 16" aria-hidden>
      <path d="M5 4.5V3.2a1 1 0 0 1 1-1h6.8a1 1 0 0 1 1 1V10a1 1 0 0 1-1 1h-1.3M3.2 5h7.1a1 1 0 0 1 1 1v6.8a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}
