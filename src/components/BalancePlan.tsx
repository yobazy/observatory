import { useEffect, useState } from "react";
import { repoOn } from "../nebula/repoIds";
import { listedProject } from "../nebula/store";
import { balancePlan } from "../nebula/balancePlan";
import { useCards } from "../nebula/cards";
import { loadOf, useLoads } from "../nebula/machineLoadWatch";
import { threadLimit } from "../nebula/machineLoad";
import { waitFor } from "../nebula/launchRoom";
import { useAppState } from "../nebula/store";
import type { PlanTask } from "../nebula/router";

export function BalancePlan({tasks, change}: {tasks: PlanTask[]; change: (tasks: PlanTask[]) => void}) {
  const s = useAppState();
  const cards = useCards();
  useLoads([null, ...Object.keys(s.hubs)]);
  // The sidebar groups some clones by folder name alone. Verify identity
  // for this review before allowing the scheduler to move a task.
  const [verified, setVerified] = useState<Record<string, string>>({});
  const keys = [...new Set(tasks.flatMap((t) => t.projectId ? [listedProject(s, t.projectId)] : []))];
  const copies = Object.values(s.projects).filter((p) => keys.includes(listedProject(s, p.id)));
  const lookup = JSON.stringify(copies.flatMap((p) => {
    const m = s.machineOf[p.id] ?? null;
    if (s.repoOf[p.id] || (m && s.hubs[m]?.state !== "connected") ||
        !copies.some((q) => listedProject(s, p.id) === listedProject(s, q.id) && s.machineOf[q.id] !== s.machineOf[p.id])) return [];
    return [{ m, id: p.id, path: p.repo_path }];
  }));
  useEffect(() => {
    let live = true;
    const rows: { m: string | null; id: string; path: string }[] = JSON.parse(lookup);
    for (const { m, id, path } of rows) void repoOn(m, path).then((slug) => {
      if (live && slug) setVerified((old) => ({ ...old, [id + "/" + path]: slug.toLowerCase() }));
    }).catch(() => {});
    return () => { live = false; };
  }, [lookup]);
  const [undo, setUndo] = useState<{ before: PlanTask[]; after: PlanTask[] } | null>(null);
  // Only until the plan is edited: putting it back then would drop the edit.
  if (undo?.after === tasks) return <div className="dispatch-line dispatch-schedule">
    <span>Balanced tasks can start while you’re away.</span>
    <button type="button" className="link-btn" onClick={() => { change(undo.before); setUndo(null); }}>Undo</button>
  </div>;
  if (!tasks.some((t) => !t.policy && t.target === "project" && t.projectId && !t.needsChoice && t.mode !== "existing_chat")) return null;
  function propose() {
    const active = Object.values(s.agents).filter((a) => a.status === "running" && !a.archived);
    const places = copies.map((p) => {
      const machine = s.machineOf[p.id] ?? null;
      const load = loadOf(machine);
      const used = active.filter((a) => (s.machineOf[a.id] ?? null) === machine).length;
      const shared = cards[p.id]?.policy === "shared";
      return {
        id: p.id, path: p.repo_path, machine, load,
        repo: shared ? undefined : (s.repoOf[p.id] ?? verified[p.id + "/" + p.repo_path]),
        slots: !load || waitFor(p.id, s) ? 0 : threadLimit(s.prefs.dispatchCap, load) - used,
      };
    });
    const after = balancePlan(tasks, places);
    setUndo({ before: tasks, after });
    change(after);
  }
  return <div className="dispatch-line dispatch-schedule">
    <button type="button" className="btn btn-sm" onClick={propose}>Balance unscheduled tasks</button>
    <span>Suggest machines. Here, use Claude or Codex above 10% left. Review before dispatch.</span>
  </div>;
}
