// What you can do on the step a plan is at (S207): send an agent's steps to a
// thread, or say what you decided on your own, or what to change. Under the
// step in WorkspacePlan.tsx, on the page and beside a conversation alike.
import { useEffect, useState, type FormEvent } from "react";
import { enabledKinds } from "../nebula/actions";
import { readSettings } from "../nebula/client";
import { treeName } from "../nebula/copies";
import { settingsThere } from "../nebula/harnesses";
import { reports } from "../nebula/sharedTaskStore";
import { threadLabel, useStandings } from "../nebula/standingNow";
import { KIND_LABEL } from "../nebula/status";
import { getState, useAppState } from "../nebula/store";
import type { AgentKind } from "../nebula/types";
import { changesAsked, currentStep, jobFor, ownerOf, stepAnswered } from "../nebula/workspacePlan";
import { canTake, sendSteps, takers } from "../nebula/workspaceRun";
import { projectOf, STEP_MAX, type PlanStep, type Workspace } from "../nebula/workspaces";
import { changeWorkspaces, useWorkspaces } from "../nebula/workspaceStore";
import { useSettingsOn } from "./RunOnField";

const NEW = "";

/** An agent's steps, from this one to your next, to a new thread or one that's there. */
export function SendSteps({ ws }: { ws: Workspace }) {
  const state = useAppState();
  useStandings();
  const all = useWorkspaces();
  const project = projectOf(state, ws);
  const trees = Object.values(state.worktrees)
    .filter((t) => t.project_id === project?.id)
    .sort((a, b) => Number(b.is_main) - Number(a.is_main));
  const threads = takers(state, ws, all);
  // The thread the step's about, when it's free to take it.
  const [thread, pickThread] = useState(() => threads.find((a) => currentStep(ws)?.threads?.includes(a.id) && canTake(a, all))?.id ?? NEW);
  const [tree, pickTree] = useState("");
  const [kind, pickKind] = useState<AgentKind | "">("");
  const [here, setHere] = useState<Record<string, unknown>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => void readSettings().then(setHere, () => setError("Couldn't read which agents are set up")), []);
  const there = useSettingsOn(ws.machine);
  const settings = here && settingsThere(here, there);
  const kinds = settings ? enabledKinds(settings).filter(reports) : [];
  const agent = threads.find((a) => a.id === thread);
  const checkout = trees.find((t) => t.id === tree) ?? trees[0];
  const runs = kinds.find((k) => k === kind) ?? kinds[0];
  const ready = agent ? canTake(agent, all) : !!checkout && !!runs;
  const steps = jobFor(ws, "").run;
  const last = steps.from + steps.ids.length;

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setError("");
    try {
      await sendSteps(ws.id, agent ? { agent: getState().agents[agent.id] ?? agent } : { worktree: checkout.id, kind: runs, settings: settings! });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  if (!project) return <p className="ws-why">Its project isn't here right now, so nothing can be sent.</p>;
  return (
    <form className="ws-act" onSubmit={(e) => void send(e)}>
      <select aria-label="Send to" value={agent?.id ?? NEW} disabled={busy} onChange={(e) => pickThread(e.target.value)}>
        <option value={NEW}>New thread</option>
        {threads.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name} · {threadLabel(a)}
          </option>
        ))}
      </select>
      {!agent && trees.length > 1 && (
        <select aria-label="Where" value={checkout?.id} disabled={busy} onChange={(e) => pickTree(e.target.value)}>
          {trees.map((t) => (
            <option key={t.id} value={t.id}>
              {treeName(t)}
            </option>
          ))}
        </select>
      )}
      {!agent && kinds.length > 1 && (
        <select aria-label="Agent" value={runs} disabled={busy} onChange={(e) => pickKind(e.target.value as AgentKind)}>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      )}
      <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !ready} title={agent && !ready ? `${agent.name} is busy; pick another thread, or wait for its turn to end` : undefined}>
        {busy ? "Sending…" : steps.ids.length > 1 ? `Send steps ${steps.from + 1} to ${last}` : "Send"}
      </button>
      {settings && !agent && !kinds.length && <p className="ws-why">No Claude Code or Codex is set up on this project's machine.</p>}
      {error && (
        <p className="ws-why is-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

const ASKS: Record<string, string> = { decide: "What did you decide?", provide: "What are you handing over?", approve: "Anything to add, or to change?", verify: "What did you find, or what should change?", do: "Anything to add?" };

/** A step of yours: what came of it goes to the agent with the next steps. */
export function AnswerStep({ ws, step }: { ws: Workspace; step: PlanStep }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const owner = ownerOf(step);
  const needs = (owner === "decide" || owner === "provide") && !text.trim();
  const save = async (how: typeof stepAnswered) => {
    if (busy) return;
    setBusy(true);
    await changeWorkspaces((list) => how(list, ws.id, step.id, text, Date.now()));
    setBusy(false);
  };
  return (
    <form
      className="ws-act"
      onSubmit={(e) => {
        e.preventDefault();
        if (!needs) void save(stepAnswered);
      }}
    >
      <input className="ws-input" value={text} maxLength={STEP_MAX} placeholder={ASKS[owner]} aria-label={ASKS[owner]} onChange={(e) => setText(e.target.value)} />
      <button type="submit" className="btn btn-sm btn-primary" disabled={busy || needs}>
        {owner === "verify" || owner === "approve" ? "Looks good" : "Done"}
      </button>
      {!!text.trim() && !ws.run && (
        <button type="button" className="btn btn-sm" disabled={busy} title="Adds a step to change it and one to check it, before this one" onClick={() => void save(changesAsked)}>
          Ask for changes
        </button>
      )}
    </form>
  );
}
