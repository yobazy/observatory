// A workspace's plan (workspaces.ts): your own steps, kept with the workspace
// rather than in any one thread. Beside a conversation it tops the
// inspector's Plan tab, over that thread's own task list; on the workspace's
// page it has the room to itself. A step can point at the threads it's about.
import { useId, useRef, useState } from "react";
import { STEP_MAX, progress, stepAbout, stepAdded, stepDone, stepGone, stepMoved, stepSaid, type PlanStep, type Workspace } from "../nebula/workspaces";
import { askWorkspace, changeWorkspaces, goToThread, heldAs, openWorkspace, canLinkThread, workspaceFor } from "../nebula/workspaceStore";
import { projectOfWorktree, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { useIsLead } from "../nebula/leadCalls";
import { ContextMenu, type MenuItem } from "./Menu";
import { AgentDot } from "./StatusDot";
import { AgentIcon } from "./AgentIcon";
import { useFluid } from "./FluidLayout";
import { WorkspaceProgress } from "./WorkspaceProgress";
import "./workspaces.css";

/** How far along it is, in words: "2 of 5 done". */
export const planWords = (w: Workspace, fluid = false) => {
  const { done, all } = progress(w.plan);
  if (fluid) return all ? `${done} of ${all} personal steps done` : "From chats";
  return all ? `${done} of ${all} done` : "No steps yet";
};

/** The steps, and a line to add one. `current` is the thread it's beside. */
export function WorkspacePlan({ ws, current }: { ws: Workspace; current?: string }) {
  const fluid = useFluid();
  const [text, setText] = useState("");
  const [linked, setLinked] = useState(false);
  const saving = useRef(false);
  const add = async () => {
    if (!text.trim() || saving.current) return;
    saving.current = true;
    // What you typed stays until it's saved.
    if (await changeWorkspaces((list) => stepAdded(list, ws.id, text, Date.now(), linked && current ? [current] : []))) {
      setText((now) => now === text ? "" : now);
      setLinked(false);
    }
    saving.current = false;
  };
  return (
    <div className="ws-plan">
      {fluid && <WorkspaceProgress ws={ws} current={current} />}
      {ws.plan.length > 0 && (
        <ul className="ws-steps" aria-label={`${ws.name}'s plan`}>
          {ws.plan.map((s, i) => (
            <Step key={s.id} ws={ws} step={s} first={i === 0} last={i === ws.plan.length - 1} current={current} />
          ))}
        </ul>
      )}
      <form
        className="ws-add"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input className="ws-input" value={text} maxLength={STEP_MAX} placeholder={fluid ? "Add a personal step" : ws.plan.length ? "Add a step" : "What's the first step?"} aria-label="Add a step to the plan" onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn btn-sm" disabled={!text.trim()}>
          Add
        </button>
        {current && !!text.trim() && (
          <label className="ws-about">
            <input type="checkbox" checked={linked} onChange={(e) => setLinked(e.target.checked)} />
            It's about this thread
          </label>
        )}
      </form>
    </div>
  );
}

function Step({ ws, step, first, last, current }: { ws: Workspace; step: PlanStep; first: boolean; last: boolean; current?: string }) {
  const { agents } = useAppState();
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const words = useRef<HTMLButtonElement>(null);
  const about = (step.threads ?? []).map((t) => agents[t]).filter((a): a is Agent => !!a);

  const save = () => {
    const said = draft;
    setDraft(null);
    if (said !== null && said.trim() && said.trim() !== step.text) void changeWorkspaces((list) => stepSaid(list, ws.id, step.id, said, Date.now()));
  };
  /** Out of the field by key: back to the step's words, not the page's top. */
  const back = () => requestAnimationFrame(() => words.current?.focus());

  const threads: MenuItem[] = ws.threads.flatMap((t) => {
    const on = !!step.threads?.includes(t);
    return agents[t] ? [{ label: agents[t].name, checked: on, run: () => void changeWorkspaces((list) => stepAbout(list, ws.id, step.id, t, !on, Date.now())) }] : [];
  });
  const items: MenuItem[] = [
    { label: "Edit", run: () => setDraft(step.text) },
    ...(threads.length ? [{ label: "About", sub: threads, run: () => {} }] : []),
    ...(first ? [] : [{ label: "Move up", separated: true, run: () => void changeWorkspaces((list) => stepMoved(list, ws.id, step.id, -1, Date.now())) }]),
    ...(last ? [] : [{ label: "Move down", separated: first, run: () => void changeWorkspaces((list) => stepMoved(list, ws.id, step.id, 1, Date.now())) }]),
    { label: "Remove", destructive: true, separated: true, run: () => void changeWorkspaces((list) => stepGone(list, ws.id, step.id, Date.now())) },
  ];

  return (
    <li className={`ws-step${step.done ? " is-done" : ""}`}>
      <input type="checkbox" checked={!!step.done} aria-labelledby={id} onChange={() => void changeWorkspaces((list) => stepDone(list, ws.id, step.id, !step.done, Date.now()))} />
      <div className="ws-step-main">
        {draft === null ? (
          <button ref={words} type="button" id={id} className="ws-step-text" title="Click to edit" onClick={() => setDraft(step.text)}>
            {step.text}
          </button>
        ) : (
          <textarea
            className="ws-input"
            rows={Math.min(5, 1 + Math.floor(draft.length / 36))}
            autoFocus
            value={draft}
            maxLength={STEP_MAX}
            aria-label="The step"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
              // Esc ends the edit, not the panel or page it's on.
              e.preventDefault();
              e.stopPropagation();
              if (e.key === "Enter") save();
              else setDraft(null);
              back();
            }}
          />
        )}
        {about.length > 0 && (
          <span className="ws-refs">
            {about.map((a) => (
              <button key={a.id} type="button" className="ws-ref" disabled={a.id === current} title={a.id === current ? `${a.name}, this thread` : `Open ${a.name}`} onClick={() => goToThread(a.id)}>
                <AgentDot agent={a} plate={<AgentIcon agent={a} size={12} />} />
                <span>{a.id === current ? "This thread" : a.name}</span>
              </button>
            ))}
          </span>
        )}
      </div>
      <button
        type="button"
        className="icon-btn ws-step-more"
        aria-label={`More for “${step.text}”`}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ x: r.right - 170, y: r.bottom + 4 });
        }}
      >
        ⋯
      </button>
      {menu && <ContextMenu items={items} {...menu} label="Step" onClose={() => setMenu(null)} />}
    </li>
  );
}

/** Over the inspector's own Plan: the workspace's, or the way to make one. */
export function InspectorWorkspace({ agent }: { agent: Agent }) {
  const state = useAppState();
  const fluid = useFluid();
  const lead = useIsLead(agent.id);
  const ws = workspaceFor(state, agent);
  if (!ws) {
    if (lead || agent.archived || !canLinkThread(projectOfWorktree(state, agent.worktree_id))) return null;
    return (
      <p className="ws-invite">
        <span>Keep a plan of your own here, with the threads that go with it.</span>
        <button type="button" className="btn btn-sm" onClick={() => askWorkspace({ kind: "pick", thread: agent.id })}>
          Add to a workspace…
        </button>
      </p>
    );
  }
  return (
    <section className="insp-card ws-card" aria-label={`${ws.name}'s plan`}>
      <p className="insp-card-head">
        <span className="insp-card-title">{ws.name}</span>
        <span className="insp-plan-count">{planWords(ws, fluid)}</span>
        <button type="button" className="link-btn insp-quiet" onClick={() => openWorkspace(ws.id)} title="The plan and its threads, on a page of their own">
          Expand
        </button>
      </p>
      <WorkspacePlan key={ws.id} ws={ws} current={heldAs(state, agent).id} />
    </section>
  );
}
