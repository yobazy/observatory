import { trackRecord, medianMinutes } from "../nebula/dispatchHistory";
import { useMemo } from "react";
import { useBatches } from "../nebula/batch";
import { phaseOf, taskTitle } from "../nebula/board";
import { conditions, setAwayUntil, useConditionsVersion } from "../nebula/dispatchConditions";
import { remaining, schedule } from "../nebula/dispatchPolicy";
import { machineWords, useWaits } from "../nebula/launchRoom";
import { refreshLimits, useLimits } from "../nebula/limitsLoad";
import { providerName } from "../nebula/planLimits";
import { gb, threadLimit } from "../nebula/machineLoad";
import { loadOf, useLoads } from "../nebula/machineLoadWatch";
import { setState, useAppState } from "../nebula/store";
import { compact } from "../nebula/usageData";
import { useHolds } from "../nebula/budget";
import { holdOn } from "../nebula/budgetHold";
import "./dispatchSchedule.css";

export function DispatchRoom() {
  const s = useAppState();
  const batches = useBatches();
  const waits = useWaits();
  const holds = useHolds();
  const { busy } = useLimits();
  const machines = [null, ...Object.keys(s.hubs)];
  useLoads(machines);
  useConditionsVersion();
  const now = Date.now();
  const env = conditions();
  const away = env.awayUntil > now;
  const tasks = useMemo(() => batches.filter((b) => !b.dismissed).flatMap((b) => b.tasks), [batches]);
  const { ordered, unlocks } = schedule(tasks, env, now);
  const pending = ordered.filter((t) => t.state === "pending");
  const held = pending.filter((t) => waits.has(t.id) || holdOn(t, holds));
  const next = ordered.filter((t) => unlocks.has(t.id) && !t.done).sort((a,b) => unlocks.get(b.id)! - unlocks.get(a.id)!)[0];
  const history = useMemo(() => {
    const records = trackRecord(batches, s.agents, Date.now());
    return (["claude", "codex"] as const).map((kind) => {
      const record = records.get(kind);
      const buckets = s.usage?.buckets.filter((b) => b.source === kind);
      return { kind, record,
        output: buckets?.length ? compact(buckets.reduce((n, b) => n + b.output, 0)) : null };
    });
  }, [batches, s.agents, s.usage, s.machineOf, s.minute]);
  return (
    <div className="dispatch-room">
      <div className="dispatch-line">
        <strong>Capacity</strong>
        <span>{pending.length} queued · {held.length} held</span>
        {away ? <button className="btn btn-sm" onClick={() => setAwayUntil(0)}>Away until {new Date(env.awayUntil).toLocaleTimeString([], {hour:"numeric", minute:"2-digit"})} · I’m back</button> :
          <select value="" aria-label="Availability" onChange={(e) => setAwayUntil(Date.now() + Number(e.target.value) * 3600_000)}>
            <option value="" disabled>Available now</option>
            {[1, 4, 8, 12].map((h) => <option key={h} value={h}>Away for {h} {h === 1 ? "hour" : "hours"}</option>)}
          </select>}
        <button className="link-btn" onClick={() => setState({ view: "inbox" })}>Open Decisions</button>
      </div>
      {away && <p>Only scheduled tasks marked “Can start while away” start during this time. Unscheduled work and running threads continue as usual.</p>}
      {next && <p className="dispatch-alert">Check off “{taskTitle(next.text)}” when complete to release {unlocks.get(next.id)} dependent {unlocks.get(next.id) === 1 ? "task" : "tasks"}. Current state · {phaseOf(next, s.agents, (id) => s.queue[id]?.length ?? 0)}</p>}
      <details open={pending.length > 0}>
        <summary>Plan limits and machines</summary>
        {history.map(({kind}) => {
          const info = remaining(env.report, kind, now);
          return <div className="dispatch-meter" key={kind}>
            <strong>{providerName(kind)}</strong>
            {info ? <progress aria-label={kind + " remaining"} max={100} value={info.left} /> : <span>—</span>}
            <span>{info?.label ?? "No fresh reading"}</span>
          </div>;
        })}
        {machines.map((m) => {
          const load = m && s.hubs[m]?.state !== "connected" ? null : loadOf(m);
          const disks = load?.disks.map((d) => d.free);
          return <div className="dispatch-line" key={m ?? ""}>
            <strong>{machineWords(s, m)}</strong>
            {load ? <>
              <span>{load.memory ? gb(load.memory.available) + " RAM free" : "RAM unknown"}</span>
              {load.gpu_free != null && <span>{gb(load.gpu_free)} GPU free</span>}
              {load.cpu && <span>{Math.round(load.cpu.used * 100)}% CPU</span>}
              {!!disks?.length && <span>{gb(Math.min(...disks))} disk free at minimum</span>}
              <span>{load.heavy.running.length} builds · {load.heavy.waiting.length} waiting</span>
              <span>Thread limit {threadLimit(s.prefs.dispatchCap, load)}</span>
            </> : load === null ? "Unavailable" : "Checking…"}
          </div>;
        })}
        <div className="dispatch-line">
          Local plan limits apply to scheduled new threads here.
          <button className="link-btn" disabled={busy} onClick={() => void refreshLimits()}>Refresh limits</button>
        </div>
      </details>
      <details>
        <summary>Last 30 days · Dispatch outcomes</summary>
        {history.map(({kind, record, output}) => <p key={kind}>
          <strong>{providerName(kind)}</strong> · {record?.checked ?? 0} of {record?.count ?? 0} tracked tasks checked off · {record?.failed ?? 0} failed or stopped
          {!!record?.delay.length && " · " + medianMinutes(record.delay) + " min median to start"}
          {!!record?.turnaround.length && " · " + medianMinutes(record.turnaround) + " min median to check-off"}
          {" · "}{output ? output + " output tokens locally" : "usage unavailable"}
        </p>)}
        <p>Tasks with known agents across machines. Check-offs are manual. Local token totals include work outside Dispatch.</p>
        <div className="dispatch-line">
          <button className="btn btn-sm" onClick={() => setState({view:"usage"})}>Usage by project</button>
          <button className="btn btn-sm" onClick={() => setState({view:"metrics"})}>Review task outcomes</button>
        </div>
      </details>
    </div>
  );
}
