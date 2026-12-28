import { forecasts } from "../nebula/turnForecast";
import { useCards } from "../nebula/cards";
import { useBatches } from "../nebula/batch";
import { localModels, askModels } from "../nebula/models";
import { opening, recommend } from "../nebula/adaptive";
import { useEffect } from "react";
import { checkProviders, conditions, useConditionsVersion } from "../nebula/dispatchConditions";
import { type Policy } from "../nebula/dispatchPolicy";
import { useLimits } from "../nebula/limitsLoad";
import { machineWords } from "../nebula/launchRoom";
import { KIND_LABEL } from "../nebula/harnesses";
import { useAppState } from "../nebula/store";
import type { PlanTask } from "../nebula/router";
import "./dispatchSchedule.css";

interface Props {
  task: PlanTask;
  earlier: Pick<PlanTask, "id" | "text" | "mode" | "projectId">[];
  change: (policy: Policy | undefined) => void;
}

function localTime(at?: number) {
  if (!at) return "";
  const d = new Date(at);
  return new Date(at - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function DispatchSchedule({ task, earlier, change }: Props) {
  const state = useAppState();
  const machine = state.machineOf[task.projectId ?? ""] ?? null;
  const canRoute = !machine && task.target === "project" && task.mode !== "existing_chat";
  const p = task.policy ?? {};
  useLimits();
  useConditionsVersion();
  useEffect(() => { if (canRoute) checkProviders(); }, [canRoute]);
  const env = conditions();
  useEffect(() => {
    if (p.learn) env.enabled.forEach(k => askModels(k, null));
  }, [p.learn, env.enabled]);
  const batches = useBatches();
  const history = p.learn ? batches.flatMap(b => b.tasks) : [];
  const minutes = p.learn && forecasts(history, Date.now())(task);
  const pick = recommend(task, history, state.agents, env, localModels, Date.now());
  const forecast = opening(task, env, Date.now());
  const previous = earlier.find(x => x.id === p.after);
  const cards = useCards();
  const gate = previous?.mode === "new_worktree" && previous.projectId && !state.machineOf[previous.projectId] &&
    cards[previous.projectId]?.policy !== "shared" && (!("state" in previous) || previous.state === "pending" || !!("createdBranch" in previous && previous.createdBranch));

  const external = p.provider === "pi" || p.provider === "open_code";
  const set = (patch: Policy) => change({ ...p, ...patch });
  return (
    <details className="dispatch-schedule">
      <summary>Schedule{task.target === "project" && task.projectId && " · " + machineWords(state, machine)}
        {p.priority && p.priority !== "normal" && " · " + p.priority}
        {pick.why && " · " + pick.why}
        {pick.kind && " · " + KIND_LABEL[pick.kind]}
        {p.learn && " · adaptive"}
        {p.reserve ? " · keep " + p.reserve + "% free" : ""}
        {p.after && (p.verified ? " · after verified merge" : " · after check-off")}
        {p.startAt && " · " + new Date(p.startAt).toLocaleString()}
        {p.gpuGB && " · " + p.gpuGB + " GB GPU"}
        {p.heavy && " · heavy"}
        {task.policy && (p.independent ? " · can start away" : " · when here")}
      </summary>
      <div className="dispatch-fields">
        <label>Priority
          <select value={p.priority ?? "normal"} onChange={(e) => set({ priority: e.target.value as Policy["priority"] })}>
            <option value="first">First</option><option value="normal">Normal</option><option value="background">Background</option>
          </select>
        </label>
        {canRoute && <label>Agent
          <select value={p.provider ?? ""} onChange={(e) => set({ provider: (e.target.value || undefined) as Policy["provider"], learn: undefined })}>
            <option value="">Usual agent</option>
            <option value="either">Claude or Codex · more room</option>
            <option value="claude">Wait for Claude</option>
            <option value="codex">Wait for Codex</option>
            {(["pi", "open_code"] as const).map((kind) => (env.enabled.includes(kind) || kind === p.provider) &&
              <option key={kind} value={kind}>{KIND_LABEL[kind]} · configured model</option>)}
          </select>
        </label>}
        {canRoute && p.provider && !external && <label>Start above
          <select value={p.reserve ?? 0} onChange={(e) => set({ reserve: Number(e.target.value) })}>
            {[...new Set([0, 10, 20, 30, 50, p.reserve ?? 0])].sort((a,b) => a-b).map((n) => <option key={n} value={n}>{n}% left</option>)}
          </select>
        </label>}
        {!!earlier.length && <label>Wait for
          <select value={p.after ?? ""} onChange={(e) => set({ after: e.target.value || undefined, verified: false })}>
            <option value="">No prerequisite</option>
            {earlier.map((t) => <option key={t.id} value={t.id}>{t.text.slice(0, 55)}</option>)}
          </select>
        </label>}
        {p.after && (gate || p.verified) && <label><input type="checkbox" checked={!!p.verified}
          onChange={e => set({ verified: e.target.checked })} /> Require merged PR with passing checks</label>}
        {canRoute && p.provider === "either" && <label><input type="checkbox" checked={!!p.learn}
          onChange={e => set({ learn: e.target.checked })} /> Learn model choice from outcomes</label>}
        <label>Earliest start
          <input type="datetime-local" value={localTime(p.startAt)} onChange={(e) => set({ startAt: e.target.value ? new Date(e.target.value).getTime() : undefined })} />
        </label>
        <label>Free GPU memory
          <select value={p.gpuGB ?? 0} onChange={(e) => set({ gpuGB: Number(e.target.value) || undefined })}>
            <option value={0}>Not required</option>
            {[2, 4, 8, 12, 16, 24].map((n) => <option key={n} value={n}>{n} GB</option>)}
          </select>
        </label>
        <label><input type="checkbox" checked={!!p.heavy} onChange={(e) => set({ heavy: e.target.checked })} /> Wait for builds and busy CPU</label>
        <label><input type="checkbox" checked={!!p.independent} onChange={(e) => set({ independent: e.target.checked })} /> Can start while away</label>
        {task.policy && <button type="button" className="link-btn" onClick={() => change(undefined)}>Use defaults</button>}
      </div>
      {forecast && forecast.at > Date.now() && <p>Next possible plan opening · {forecast.kind} · {new Date(forecast.at).toLocaleString()}. Limits checked again before launch.</p>}
      {minutes && <p>Estimated first turn · {minutes} min. Shorter adaptive tasks at the same priority in this plan can go first.</p>}
      {p.learn && <p>{pick.reason}. Compares check-offs and verified merges against stopped runs in this project over 90 days. Needs five results per model. Holds 5% per recent start.</p>}
      {p.verified && p.after && <p>{gate ? "Waits for a clean, matching commit on the earlier task’s new branch. A check-off alone won’t release it." : "Choose an earlier new local worktree or switch to check-off."}</p>}
      {external && <p>Uses the model configured for this agent. Check that it runs locally if required. No plan readings.</p>}
      {p.provider && (!external || pick.why) && <p>{pick.why ?? "Would use " + KIND_LABEL[pick.kind!] + " now. Checks enabled agents and limits again at launch."}</p>}
      {(p.heavy || p.gpuGB) && <p>One scheduled heavy or GPU task at a time per machine. GPU readings require Linux and NVIDIA.</p>}
      {p.after && !earlier.some((t) => t.id === p.after) && <p>The prerequisite is missing. Use defaults or select another task.</p>}
      {!canRoute && <p>Existing chats keep their agent. Local limits don’t describe remote accounts.</p>}
    </details>
  );
}
