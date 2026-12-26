import { useMemo } from "react";
import { useBatches } from "../nebula/batch";
import { trackRecord, trackHint } from "../nebula/dispatchHistory";
import { gb, diskFolder, shortage } from "../nebula/machineLoad";
import { loadOf, useLoads } from "../nebula/machineLoadWatch";
import { machineWords, waitFor } from "../nebula/launchRoom";
import { listedProject, useAppState } from "../nebula/store";
import { providerName } from "../nebula/planLimits";
import type { PlanTask } from "../nebula/router";

// A matching folder name is a useful hint, never permission to move code.
// The exact destination is part of the review before Dispatch.
export function DispatchMachine({ task, move }: { task: PlanTask; move: (id: string) => void }) {
  const s = useAppState();
  const batches = useBatches();
  const history = useMemo(() => trackRecord(batches, s.agents, Date.now()), [batches, s.agents]);
  const id = task.projectId!;
  const choices = Object.values(s.projects).filter((p) => listedProject(s, p.id) === listedProject(s, id));
  useLoads([...new Set(choices.map((p) => s.machineOf[p.id] ?? null))]);
  const hint = trackHint(history, id);
  const options = choices.map((p) => {
    const machine = s.machineOf[p.id] ?? null;
    const load = loadOf(machine);
    const offline = machine && s.hubs[machine]?.state !== "connected";
    const why = offline ? "Offline" : waitFor(p.id, s) ||
      (load && shortage(load, diskFolder(p.repo_path), 0, machineWords(s, machine))) ||
      (task.policy?.gpuGB && (load?.gpu_free ?? 0) < task.policy.gpuGB * 1024 ** 3 ? "GPU memory unavailable" : null);
    return { p, machine, load, offline, why };
  });
  return <>
    {options.length > 1 && <div className="dispatch-fields">
      {options.map(({p, machine, load, offline, why}) =>
        <button key={p.id} type="button" className="btn btn-sm" disabled={!!offline || p.id === id}
          title={p.repo_path} onClick={() => move(p.id)}>
          {p.id === id ? "✓ " : ""}{machineWords(s, machine)} · {why || (load?.memory ? gb(load.memory.available) + " RAM free" : "Checking capacity")}
        </button>)}
    </div>}
    {options.length > 1 && <p>{s.projects[id]?.repo_path} · Switching copies resets the checkout and agent choice.</p>}
    {hint && <p>Higher check-off rate here with {providerName(hint)} in the last 30 days. Compare task mix before choosing.</p>}
  </>;
}
