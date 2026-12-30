// One task of the board (S173): its steps to write or draft, and its current
// one to act on: send an agent's, or do, decide or sign off your own.
import { treeName } from "../nebula/copies";
import { useEffect, useState } from "react";
import { createAgent, enabledKinds, followUp } from "../nebula/actions";
import { byName } from "../nebula/byName";
import { readSettings, runRouter } from "../nebula/client";
import { settingsThere } from "../nebula/harnesses";
import { listedProject, setState, useAppState } from "../nebula/store";
import { threadLabel, useStandings } from "../nebula/standingNow";
import { KIND_LABEL } from "../nebula/status";
import { heldNow, reports, saveTask, useSharedTasks } from "../nebula/sharedTaskStore";
import { assignment, complete, current, human, markDone, owners, parsePlan, planRequest, revise, signoff, template,
  type Owner, type SharedTask, type Step } from "../nebula/sharedTasks";
import type { AgentKind, Project } from "../nebula/types";
import { useSettingsOn } from "./RunOnField";
import { Scrim } from "./Scrim";
import { useEscape } from "./Dialogs";

interface Props {
  task?: SharedTask;
  projects: Project[];
  initial: string;
  close: () => void;
}

export function SharedTaskDialog({ task, projects, initial, close }: Props) {
  const { verify } = useSharedTasks();
  const [project, setProject] = useState(task?.project ?? initial);
  const [title, setTitle] = useState(task?.title ?? "");
  const [original, setOriginal] = useState(task);
  const [editing, edit] = useState(!task);
  const [steps, setSteps] = useState<Step[]>(() => task?.steps ?? (project ? template(verify[project] ?? true) : [{ owner: "do", text: "" }]));
  const [saveDefault, setDefault] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const i = task ? current(task) : -1;
  const active = task?.steps[i];
  const finalCheck = steps.at(-1)?.owner === "verify";
  const [warned, setWarned] = useState(false);
  const typed = !!note.trim() || (editing && (title !== (task?.title ?? "") || (!!task && JSON.stringify(steps) !== JSON.stringify(task.steps))));
  useEscape(dismiss, busy);

  /** Closed with words in it unsaved: said once, then let go. */
  function dismiss() {
    if (!typed || warned) return close();
    setWarned(true);
    setError("This isn't saved yet. Close again to discard it.");
  }

  async function attempt(action: () => void | Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  function finish(next?: SharedTask, defaultValue?: boolean) {
    saveTask(editing ? original : task, next, defaultValue);
    close();
  }

  function save() {
    if (!title.trim() || !steps.length || steps.some(s => !s.text.trim())) throw Error("Give the task and each step a description.");
    if (!project && steps.some(s => !human(s))) throw Error("Choose a project for agent work.");
    const cleaned = steps.map(s => ({ ...s, text: s.text.trim() }));
    finish({ id: task?.id ?? crypto.randomUUID(), title: title.trim(), project, steps: cleaned,
      later: task?.later && cleaned.some(s => !s.done) }, saveDefault ? finalCheck : undefined);
  }

  function move(n: number, offset: number) {
    const next = [...steps];
    next.splice(n + offset, 0, ...next.splice(n, 1));
    setSteps(next);
  }

  function change(n: number, patch: Partial<Step>) {
    setSteps(steps.map((s, j) => j === n ? { ...s, ...patch } : s));
  }

  return <Scrim onMouseDown={e => e.target === e.currentTarget && !busy && dismiss()}>
    <div className="dialog launch-dialog sb-dialog" role="dialog" aria-modal="true" aria-label={editing ? "Task plan" : title}>
      <div className="sb-line"><strong>{editing ? "Task plan" : projects.find(p => p.id === project)?.name ?? (project ? "Unavailable project" : "Personal")}</strong>
        <button className="btn btn-sm" disabled={busy} onClick={dismiss}>Close</button></div>
      <fieldset disabled={busy}>
        {editing ? <>
          <select aria-label="Project" value={project} disabled={!!task} onChange={e => {
            const p = e.target.value;
            setProject(p);
            setDefault(false);
            if (JSON.stringify(steps) === JSON.stringify(template(verify[project] ?? true)) || (!project && !steps[0]?.text))
              setSteps(p ? template(verify[p] ?? true) : [{ owner: "do", text: "" }]);
          }}>
            <option value="">Personal</option>
            {byName(projects).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <textarea aria-label="Task" autoFocus value={title} placeholder="What needs to happen?" onChange={e => setTitle(e.target.value)} />
          {!task && <div className="sb-line">
            {project && <button className="btn" disabled={!title.trim()} title="Replace the draft steps using your Dispatch router"
              onClick={() => attempt(async () => {
                const raw = await runRouter(planRequest(title, finalCheck), () => JSON.stringify([
                  { owner: "work", text: "Assess " + title }, { owner: "decide", text: "Choose an approach" }, ...template(finalCheck),
                ]));
                setSteps(parsePlan(raw, finalCheck));
              })}>Draft steps with agent</button>}
            <button className="btn" onClick={() => { setSteps([{ owner: "do", text: title }]); setDefault(false); }}>Just me</button>
            {project && <button className="btn" onClick={() => setSteps(template(verify[project] ?? true))}>Reset to project plan</button>}
          </div>}
          <p className="sb-note">Steps run in order. Saving a plan does not start an agent.</p>
          {steps.map((s, n) => s.done ? <p key={n} className="sb-note">✓ {s.text}</p> :
            <div className="sb-line" key={n}>
              <select aria-label={"Step " + (n + 1) + " owner"} value={s.owner}
                onChange={e => change(n, { owner: e.target.value as Owner, thread: undefined })}>
                {Object.entries(owners).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
              <input aria-label={"Step " + (n + 1)} value={s.text} placeholder="Describe this step" onChange={e => change(n, { text: e.target.value })} />
              <button className="btn btn-sm" disabled={!n || steps[n-1].done} aria-label="Move step up" onClick={() => move(n, -1)}>↑</button>
              <button className="btn btn-sm" disabled={n === steps.length-1} aria-label="Move step down" onClick={() => move(n, 1)}>↓</button>
              <button className="btn btn-sm" aria-label="Remove step" onClick={() => setSteps(steps.filter((_, j) => j !== n))}>×</button>
            </div>)}
          <div className="sb-line">
            <button className="btn" onClick={() => {
              const next = [...steps];
              next.splice(finalCheck && !steps.at(-1)?.done ? steps.length - 1 : steps.length, 0, { owner: project ? "work" : "do", text: "" });
              setSteps(next);
            }}>+ Add step</button>
            {project && !steps.at(-1)?.done && <label><input type="checkbox" checked={finalCheck}
              onChange={() => setSteps(finalCheck ? steps.slice(0, -1) : [...steps, signoff()])} /> Final verification by me</label>}
          </div>
          {project && <label><input type="checkbox" checked={saveDefault} onChange={e => setDefault(e.target.checked)} /> Remember this verification choice for new tasks in this project</label>}
          <button className="btn btn-primary" onClick={() => attempt(save)}>Save task</button>
        </> : task && <>
          <h2>{title}</h2>
          <p className="sb-note">{i < 0 ? task.steps.length : i} of {task.steps.length} complete</p>
          {task.steps.map((s, n) => <StepRow key={n} step={s} index={n} active={i === n} project={project} />)}
          {task.later ? <button className="btn" onClick={() => attempt(() => finish({ ...task, later: false }))}>Resume task</button> :
            active && <>
              {human(active) ? <>
                <textarea aria-label="Response" value={note} placeholder="Decision, result or changes to request" onChange={e => setNote(e.target.value)} />
                <div className="sb-line">
                  <button className="btn btn-primary" disabled={["provide","decide"].includes(active.owner) && !note.trim()}
                    onClick={() => attempt(() => finish(complete(task, note)))}>
                    {["verify","approve"].includes(active.owner) ? "Looks good" : "Complete step"}
                  </button>
                  {project && <button className="btn" disabled={!note.trim()} title="Add revision and verification steps before your sign-off"
                    onClick={() => attempt(() => finish(revise(task, note)))}>Request changes</button>}
                  <button className="btn" onClick={() => attempt(() => finish({ ...task, later: true }))}>Later</button>
                </div>
              </> : <AgentStep task={task} attempt={attempt} finish={finish} />}
            </>}
          {!task.run && <div className="sb-line">
            <button className="btn" onClick={() => { setOriginal(task); setSteps(task.steps); edit(true); }}>Edit plan</button>
            {i < 0 && <button className="btn" onClick={() => attempt(() => finish({ ...task,
              steps: task.steps.map((s, n) => n === task.steps.length - 1 ? { ...s, done: false, note: undefined } : s) }))}>Reopen last step</button>}
            <button className="link-btn" onClick={() => deleting ? attempt(() => finish()) : setDeleting(true)}>
              {deleting ? "Confirm removal from board" : "Remove task"}
            </button>
          </div>}
        </>}
      </fieldset>
      {busy && <p role="status">Working…</p>}
      {error && <p className="dialog-error" role="alert">{error}</p>}
    </div>
  </Scrim>;
}

function StepRow({ step, index, active, project }: { step: Step; index: number; active: boolean; project: string }) {
  const state = useAppState();
  useStandings();
  const agent = step.thread && state.agents[step.thread];
  return <div className={"sb-step " + (step.done ? "finished" : active ? "active" : "")}>
    <div className="sb-line"><strong>{step.done ? "✓ " : index + 1 + " · "}{owners[step.owner]}</strong>
      {agent && <button className="link-btn" onClick={() => setState({ view: "sessions", selectedProject: project, selectedSession: { Agent: agent.id } })}>
        {agent.name} · {threadLabel(agent)}
      </button>}
    </div>
    <p>{step.text}</p>
    {(step.failed || step.note) && <p className="sb-note">{step.failed ? "Failed: " + step.failed : step.note}</p>}
  </div>;
}

function AgentStep({ task, attempt, finish }: {
  task: SharedTask;
  attempt: (action: () => void | Promise<void>) => Promise<void>;
  finish: (next: SharedTask) => void;
}) {
  const state = useAppState();
  useStandings();
  const { tasks } = useSharedTasks();
  const i = current(task);
  // The project's checkouts on every machine that has it, this one's first.
  const trees = Object.values(state.worktrees).filter(w => listedProject(state, w.project_id) === task.project)
    .sort((a, b) => Number(!!state.machineOf[a.id]) - Number(!!state.machineOf[b.id]) || Number(b.is_main) - Number(a.is_main));
  const on = (id: string) => state.machineOf[id] ? " on " + state.machineOf[id] : "";
  const threads = Object.values(state.agents).filter(a => !a.archived && a.role === "worker" && reports(a.kind) && trees.some(w => w.id === a.worktree_id));
  const last = task.steps.slice(0, i + 1).reverse().find(s => s.thread)?.thread;
  const [thread, choose] = useState(threads.find(a => a.id === last)?.id ?? "");
  const [tree, checkout] = useState(trees[0]?.id ?? "");
  const [here, loaded] = useState<Record<string, unknown>>();
  const there = useSettingsOn(state.machineOf[tree] ?? null);
  const settings = here && settingsThere(here, there);
  const [kind, pick] = useState<AgentKind>("claude");
  useEffect(() => {
    void readSettings().then(s => {
      loaded(s);
      pick(enabledKinds(s).find(reports) ?? "claude");
    }).catch(() => loaded({ claude_enabled: false }));
  }, []);
  const kinds: AgentKind[] = settings ? enabledKinds(settings).filter(reports) : [];
  const agent = threads.find(a => a.id === thread);
  const idle = agent && ["finished", "fresh"].includes(agent.status) && !tasks.some(t => t.run?.thread === thread);
  const canSend = thread ? idle : trees.some(w => w.id === tree) && kinds.includes(kind);
  const nextHuman = task.steps.findIndex((s, n) => n >= i && human(s));
  const end = nextHuman < 0 ? task.steps.length : nextHuman;

  async function send() {
    if (!canSend) return;
    const token = crypto.randomUUID();
    const job = assignment(task, token);
    let id = thread;
    if (agent) await followUp(agent, job.prompt, { select: false });
    else id = await createAgent({ worktree: tree, kind, settings: settings!, prompt: job.prompt, select: false, name: task.title }) ?? "";
    if (!id) throw Error("The thread did not start.");
    finish({ ...task, run: { token, thread: id, end: job.end, at: Date.now() },
      steps: task.steps.map((s, n) => n >= i && n < job.end ? { ...s, thread: id } : s) });
  }

  const held = heldNow(state, task);
  const agentOpen = !!state.agents[task.steps[i]?.thread ?? ""];
  return <>
    {held && <p role="status">{held}.</p>}
    {task.run ? <>
      <p className="sb-note">{held ? agentOpen ? "Open the thread above to see where it is." : "" : "Waiting for a step report."} Stop tracking to send the step again; the thread is left as it is.</p>
      <button className="btn" onClick={() => attempt(() => finish({ ...task, run: undefined,
        steps: task.steps.map(s => s.done ? s : { ...s, thread: undefined, failed: undefined }) }))}>Stop tracking this turn</button>
    </> : <>
      <select value={thread} onChange={e => choose(e.target.value)} aria-label="Agent thread">
        <option value="">New thread</option>
        {threads.map(a => <option key={a.id} value={a.id}>{a.name}{on(a.id)} · {threadLabel(a)}</option>)}
      </select>
      {!thread && <div className="sb-line">
        <select value={tree} onChange={e => checkout(e.target.value)} aria-label="Checkout">
          {trees.map(w => <option key={w.id} value={w.id}>{treeName(w)}{on(w.id)}</option>)}
        </select>
        <select value={kind} onChange={e => pick(e.target.value as AgentKind)} aria-label="Agent">
          {kinds.map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
      </div>}
      <p className="sb-note">Sends the task, prior results and {end === i + 1 ? "step " + end : "steps " + (i + 1) + "–" + end} to the selected agent.</p>
      <div className="sb-line">
        <button className="btn btn-primary" disabled={!canSend} onClick={() => attempt(send)}>{thread ? "Send to thread" : "Start agent"}</button>
        {agent && <button className="btn" onClick={() => attempt(() => finish({ ...task,
          steps: task.steps.map((s, n) => n === i ? { ...s, thread } : s) }))}>Link without sending</button>}
      </div>
    </>}
    <button className="link-btn" onClick={() => attempt(() => finish(markDone(task)))}>Mark current step complete manually</button>
  </>;
}
