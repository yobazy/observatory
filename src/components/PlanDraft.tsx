// What a lead suggests for a bigger task (S207), where you see it: a step on
// its workspace's page, a whole new task under its project, and the dialog
// that changes either before it's added. On the lead's desk it's one of its
// questions (DeskQuestions.tsx). Nothing is in a plan until you add it.
import { useState, type FormEvent } from "react";
import { answerPlan, useDrafts, type Draft } from "../nebula/leadPlanRunner";
import type { DraftStep, PlanAsk } from "../nebula/leadPlans";
import { owners, type Owner } from "../nebula/sharedTasks";
import { flash, listedProject, useAppState } from "../nebula/store";
import { cleanName, cleanStep, NAME_MAX, STEP_MAX } from "../nebula/workspaces";
import { yours } from "../nebula/workspacePlan";
import { askWorkspace, openWorkspace } from "../nebula/workspaceStore";
import { useEscape } from "./Dialogs";
import { Scrim } from "./Scrim";
import { WorkspaceGlyph } from "./WorkspaceBar";
import "./workspaces.css";

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const changeDraft = (lead: string, key: string) => askWorkspace({ kind: "draft", lead, key });

/** A suggested task as it would be: its goal, and whose each step is. */
export function DraftPlan({ ask }: { ask: PlanAsk }) {
  if (ask.plan === "step") return null;
  return (
    <div className="ws-draft-plan">
      <p>
        <b>Goal:</b> {ask.goal}
      </p>
      <ol>
        {ask.steps.map((s, i) => (
          <li key={i}>
            {s.text} <small>{yours({ id: "", ...s }) ? "You" : "Agent"}</small>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Add it as it is, or say no. */
function useAnswer({ lead, open }: Draft) {
  const [busy, setBusy] = useState(false);
  const answer = async (as: PlanAsk | null) => {
    if (busy) return null;
    setBusy(true);
    try {
      return { where: await answerPlan(lead.agentId, lead.projectId, open, as) };
    } catch (e) {
      flash(`${as ? "It wasn't added" : "Your answer didn't go"}: ${said(e)}`, 6000);
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, answer };
}

/** A step its lead suggests, on the workspace's page. */
export function StepDrafts({ workspace }: { workspace: string }) {
  const drafts = useDrafts().filter((d) => d.ws?.id === workspace);
  return drafts.map((d) => <StepDraft key={d.open.key} draft={d} />);
}

function StepDraft({ draft }: { draft: Draft }) {
  const { busy, answer } = useAnswer(draft);
  const { ask, key } = draft.open;
  if (ask.plan !== "step") return null;
  return (
    <section className="ws-draft" aria-label={`${draft.lead.title} suggests a step`}>
      <b>{draft.lead.title} suggests a step</b>
      <p>
        {ask.before ? `Before “${ask.before}”: ` : ""}“{ask.step.text}” <small>{yours({ id: "", ...ask.step }) ? "You" : "Agent"}</small>
        {ask.why && <span className="ws-draft-why"> {ask.why}</span>}
      </p>
      <div>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void answer(ask)}>
          Add it
        </button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => changeDraft(draft.lead.agentId, key)}>
          Change…
        </button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void answer(null)}>
          No thanks
        </button>
      </div>
    </section>
  );
}

/** The bigger tasks a project's lead suggests, under it in the sidebar. */
export function TaskDrafts({ project }: { project: string }) {
  const state = useAppState();
  const drafts = useDrafts().filter((d) => d.open.ask.plan === "task" && d.lead.projectId && listedProject(state, d.lead.projectId) === project);
  if (!drafts.length) return null;
  return (
    <div className="ws-side is-draft" role="group" aria-label="Suggested by the lead">
      {drafts.map(({ lead, open }) => (
        <button type="button" key={open.key} onClick={() => changeDraft(lead.agentId, open.key)} title="Look at it, change it, and add it or say no">
          <WorkspaceGlyph />
          <span className="ws-pick-name">{open.ask.plan === "task" && open.ask.name}</span>
          <span className="ws-next">
            <span className="is-yours">Draft</span> · {lead.title} suggests it
          </span>
        </button>
      ))}
    </div>
  );
}

const close = () => askWorkspace(null);

/** The dialog for one, or nothing once it's answered. */
export function DraftDialog({ lead, askKey }: { lead: string; askKey: string }) {
  const draft = useDrafts().find((d) => d.lead.agentId === lead && d.open.key === askKey);
  return draft ? <ChangeDraft draft={draft} /> : null;
}

function ChangeDraft({ draft }: { draft: Draft }) {
  const { ask } = draft.open;
  const { busy, answer } = useAnswer(draft);
  const task = ask.plan === "task";
  const [name, setName] = useState(task ? ask.name : "");
  const [goal, setGoal] = useState(task ? ask.goal : "");
  const [steps, setSteps] = useState<DraftStep[]>(task ? ask.steps : [ask.step]);
  useEscape(close, busy);
  const kept = steps.filter((s) => cleanStep(s.text));
  const ready = kept.length > 0 && (!task || !!cleanName(name));
  const set = (i: number, s: Partial<DraftStep>) => setSteps(steps.map((x, j) => (j === i ? { ...x, ...s } : x)));
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const went = await answer(task ? { ...ask, name: cleanName(name), goal: cleanStep(goal), steps: kept } : { ...ask, step: kept[0] });
    if (!went) return;
    close();
    if (went.where) openWorkspace(went.where);
  };
  return (
    <Scrim returnFocus onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <form className="dialog ws-change" role="dialog" aria-modal="true" aria-labelledby="ws-draft-title" onSubmit={(e) => void add(e)}>
        <h2 id="ws-draft-title">
          {draft.lead.title} suggests {task ? "a bigger task" : `a step for ${draft.ws?.name ?? ask.task}`}
        </h2>
        {task && (
          <>
            <label className="ws-field">
              Name
              <input autoFocus className="setting-input" value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="ws-field">
              Goal
              <input className="setting-input" value={goal} maxLength={STEP_MAX} onChange={(e) => setGoal(e.target.value)} />
            </label>
          </>
        )}
        <fieldset className="ws-draft-steps">
          <legend>{task ? "Steps" : "Step"}</legend>
          {steps.map((s, i) => (
            <div key={i}>
              <input className="setting-input" autoFocus={!task} aria-label={task ? `Step ${i + 1}` : "Step"} value={s.text} maxLength={STEP_MAX} onChange={(e) => set(i, { text: e.target.value })} />
              <select className="setting-input" aria-label={task ? `Whose step ${i + 1} is` : "Whose step it is"} value={s.owner} onChange={(e) => set(i, { owner: e.target.value as Owner })}>
                {(Object.keys(owners) as Owner[]).map((o) => (
                  <option key={o} value={o}>
                    {owners[o]}
                  </option>
                ))}
              </select>
              {task && (
                <button type="button" className="icon-btn" aria-label={`Remove step ${i + 1}`} disabled={steps.length < 2} onClick={() => setSteps(steps.filter((_, j) => j !== i))}>
                  ×
                </button>
              )}
            </div>
          ))}
          {task && (
            <button type="button" className="link-btn" onClick={() => setSteps([...steps, { owner: "do", text: "" }])}>
              Add a step
            </button>
          )}
        </fieldset>
        {!task && ask.why && <p className="dialog-note">{ask.why}</p>}
        <footer className="dialog-foot">
          <span className="hint">
            <button type="button" className="link-btn" disabled={busy} onClick={() => void answer(null).then((went) => went && close())}>
              No thanks
            </button>
          </span>
          <button type="button" className="btn" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !ready}>
            Add it
          </button>
        </footer>
      </form>
    </Scrim>
  );
}
