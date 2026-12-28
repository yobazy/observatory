// Under a thread's band while it's in a workspace: the workspace, its other
// threads to switch to, and its plan, opened beside the conversation (the
// inspector) or shut to leave it alone. A thread in none has no bar.
import { progress } from "../nebula/workspaces";
import { goToThread, heldAs, newThreadIn, openWorkspace, workspaceFor } from "../nebula/workspaceStore";
import { toggleInspectorTab, useInspector } from "../nebula/inspectorStore";
import { OWN_THREAD } from "../nebula/ownThread";
import { useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { AgentDot } from "./StatusDot";
import { AgentIcon } from "./AgentIcon";
import "./workspaces.css";

export function WorkspaceBar({ agent }: { agent: Agent }) {
  const state = useAppState();
  const inspector = useInspector();
  const ws = workspaceFor(state, agent);
  if (!ws) return null;
  const here = heldAs(state, agent).id;
  const planUp = inspector.open && inspector.tab === "plan";
  const { done, all } = progress(ws.plan);
  // A thread's own window is for that one.
  const threads = OWN_THREAD ? [] : ws.threads.map((t) => state.agents[t]).filter((a): a is Agent => !!a && (!a.archived || a.id === here));
  return (
    <nav className="ws-bar" aria-label={`Workspace: ${ws.name}`}>
      <button type="button" className="ws-bar-name" onClick={() => openWorkspace(ws.id)} title={`${ws.name}: its whole plan and every thread`}>
        <WorkspaceGlyph />
        <span>{ws.name}</span>
      </button>
      <div className="ws-bar-threads">
        {threads.map((a) => (
          <button key={a.id} type="button" className={`ws-bar-thread${a.id === here ? " is-on" : ""}`} aria-current={a.id === here ? "true" : undefined} title={a.name} onClick={() => goToThread(a.id)}>
            <AgentDot agent={a} plate={<AgentIcon agent={a} size={14} />} />
            <span>{a.name}</span>
          </button>
        ))}
        {!OWN_THREAD && (
          <button type="button" className="icon-btn" onClick={() => newThreadIn(ws)} aria-label={`New thread in ${ws.name}`} title="New thread in this workspace">
            +
          </button>
        )}
      </div>
      <button type="button" className={`band-tab${planUp ? " is-on" : ""}`} aria-pressed={planUp} onClick={() => toggleInspectorTab("plan")} title={planUp ? "Hide the plan" : "Show the plan beside the conversation"}>
        Plan
        {all > 0 && (
          <span className="ws-count">
            {done}/{all}
          </span>
        )}
      </button>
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
