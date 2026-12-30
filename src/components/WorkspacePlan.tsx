// A workspace's plan (workspaces.ts): your own steps, kept with the workspace
// rather than in any one thread. Beside a conversation it tops the
// inspector's Plan tab, over that thread's own task list; on the workspace's
// page it has the room to itself. A step can point at the threads it's about.
import { useId, useRef, useState } from "react";
import { owners, type Owner } from "../nebula/sharedTasks";
import { STEP_MAX, beingDone, goalSaid, progress, stepAbout, stepAdded, stepDone, stepGone, stepMoved, stepOwned, stepSaid, type PlanStep, type Workspace } from "../nebula/workspaces";
import { isShared, laterWord, letBe, ownerOf, yours } from "../nebula/workspacePlan";
import { turnNow, useTurnClock } from "../nebula/workspaceRun";
import { askWorkspace, changeWorkspaces, goToThread, heldAs, openWorkspace, canLinkThread, workspaceFor } from "../nebula/workspaceStore";
import { projectOfWorktree, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { useIsLead } from "../nebula/leadCalls";
import { standingNow, threadLabel, useStandings } from "../nebula/standingNow";
import { ContextMenu, type MenuItem } from "./Menu";
import { AgentDot } from "./StatusDot";
import { AgentIcon } from "./AgentIcon";
import { useFluid } from "./FluidLayout";
import { WorkspaceProgress } from "./WorkspaceProgress";
import { AnswerStep, SendSteps } from "./PlanTurn";
import "./workspaces.css";

/** How far along it is, in words: "2 of 5 done". */
export const planWords = (w: Workspace, fluid = false) => {
  const { done, all } = progress(w.plan);
  if (fluid) return all ? `${done} of ${all} done` : "From chats";
  return all ? `${done} of ${all} done` : "No steps yet";
};

/** The steps, and a line to add one. `current` is the thread it's beside. */
export function WorkspacePlan({ ws, current }: { ws: Workspace; current?: string }) {
  const fluid = useFluid();
  const [text, setText] = useState("");
  const [linked, setLinked] = useState(false);
  const [owner, setOwner] = useState<Owner>("do");
  const saving = useRef(false);
  useTurnClock();
  const add = async () => {
    if (!text.trim() || saving.current) return;
    saving.current = true;
    // What you typed stays until it's saved.
    if (await changeWorkspaces((list) => stepAdded(list, ws.id, text, Date.now(), linked && current ? [current] : [], owner === "do" ? undefined : owner))) {
      setText((now) => now === text ? "" : now);
      setLinked(false);
    }
    saving.current = false;
  };
  return (
    <div className="ws-plan">
      {(ws.goal || ws.plan.length > 0) && <Goal ws={ws} />}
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
        <input className="ws-input" value={text} maxLength={STEP_MAX} placeholder={ws.plan.length ? "Add a step" : "What's the first step?"} aria-label="Add a step to the plan" onChange={(e) => setText(e.target.value)} />
        {!!text.trim() && (
          <select aria-label="Whose step" value={owner} onChange={(e) => setOwner(e.target.value as Owner)}>
            <option value="do">You</option>
            <option value="work">Agent</option>
          </select>
        )}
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

/** What it's all for, over its steps. */
function Goal({ ws }: { ws: Workspace }) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    const said = draft;
    setDraft(null);
    if (said !== null && said.trim() !== (ws.goal ?? "")) void changeWorkspaces((list) => goalSaid(list, ws.id, said, Date.now()));
  };
  if (draft === null)
    return ws.goal ? (
      <p className="ws-goal">
        <b>Goal:</b>{" "}
        <button type="button" className="ws-step-text" title="Click to edit" onClick={() => setDraft(ws.goal ?? "")}>
          {ws.goal}
        </button>
      </p>
    ) : (
      <button type="button" className="link-btn link-quiet ws-goal-add" onClick={() => setDraft("")}>
        Add a goal
      </button>
    );
  return (
    <input
      className="ws-input"
      autoFocus
      value={draft}
      maxLength={STEP_MAX}
      placeholder="What should be true when it's done?"
      aria-label="The goal"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Enter") save();
        else setDraft(null);
      }}
    />
  );
}

function Step({ ws, step, first, last, current }: { ws: Workspace; step: PlanStep; first: boolean; last: boolean; current?: string }) {
  const state = useAppState();
  const { agents } = state;
  useStandings();
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const words = useRef<HTMLButtonElement>(null);
  const shared = isShared(ws);
  const { turn, why } = turnNow(state, ws);
  const at = shared && turn?.step.id === step.id ? turn : null;
  const out = beingDone(ws, step);
  // A done one's note says what came of it; its thread is no longer the way in.
  const about = [...new Set([...(step.thread && !step.done ? [step.thread] : []), ...(step.threads ?? [])])].map((t) => agents[t]).filter((a): a is Agent => !!a);
  // What its thread is up to, while that says something: one that's finished other work isn't done with this.
  const theirs = !at && !step.done && !yours(step) && about[0] && (about[0].status === "running" || standingNow(about[0])) ? about[0] : undefined;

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
    ...(out
      ? [{ label: "Stop following this turn", hint: "The thread goes on; its steps can be sent again", run: () => void changeWorkspaces((list) => letBe(list, ws.id, Date.now())) }]
      : [
          { label: "Edit", run: () => setDraft(step.text) },
          {
            label: "Whose step",
            sub: (Object.keys(owners) as Owner[]).map((o) => ({ label: owners[o], checked: ownerOf(step) === o, radio: true, run: () => void changeWorkspaces((list) => stepOwned(list, ws.id, step.id, o, Date.now())) })),
            run: () => {},
          },
        ]),
    ...(threads.length ? [{ label: "About", sub: threads, run: () => {} }] : []),
    ...(first || out ? [] : [{ label: "Move up", separated: true, run: () => void changeWorkspaces((list) => stepMoved(list, ws.id, step.id, -1, Date.now())) }]),
    ...(last || out ? [] : [{ label: "Move down", separated: first, run: () => void changeWorkspaces((list) => stepMoved(list, ws.id, step.id, 1, Date.now())) }]),
    ...(out ? [] : [{ label: "Remove", destructive: true, separated: true, run: () => void changeWorkspaces((list) => stepGone(list, ws.id, step.id, Date.now())) }]),
  ];

  return (
    <li className={`ws-step${step.done ? " is-done" : ""}${at ? ` is-now${at.you ? " is-yours" : ""}` : ""}`} aria-current={at ? "step" : undefined}>
      <input type="checkbox" checked={!!step.done} aria-labelledby={id} onChange={() => void changeWorkspaces((list) => stepDone(list, ws.id, step.id, !step.done, Date.now()))} />
      <div className="ws-step-main">
        {draft === null ? (
          <button ref={words} type="button" id={id} className="ws-step-text" title={out ? undefined : "Click to edit"} disabled={out} onClick={() => setDraft(step.text)}>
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
        {step.note && <p className="ws-why">{step.note}</p>}
        {at && why && <p className="ws-why">{why}</p>}
        {at?.you && !yours(step) && ws.run && agents[step.thread ?? ""]?.status !== "needs_feedback" && (
          <span>
            <button type="button" className="btn btn-sm" title="Its report didn't come, or said it failed: pick a thread and send the steps from here again" onClick={() => void changeWorkspaces((list) => letBe(list, ws.id, Date.now()))}>
              Send again…
            </button>
          </span>
        )}
        {at && !step.done && (yours(step) ? <AnswerStep ws={ws} step={step} /> : !ws.run && (at.you || !step.thread) && <SendSteps ws={ws} />)}
      </div>
      {shared && (
        <span className={`ws-whose${at ? (at.you ? " is-yours" : " is-theirs") : theirs ? " is-theirs" : ""}`}>{at ? at.word : theirs ? `Agent: ${threadLabel(theirs).toLowerCase()}` : laterWord(ws, step)}</span>
      )}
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
