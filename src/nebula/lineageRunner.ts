// Keeps the record of who started each thread (lineage.ts) up to date with
// the daemon's agents: each new one is placed (paired with its spawn-log
// line, or yours), and a parent that's gone leaves its children without
// one. The spawn log is read only when there's a new agent to place.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { allLanded } from "./landed";
import { lineageRecord, needsLog, parseSpawnLog, reconcile, reloadLineage, sameRecord, saveLineage, SETTLE_MS, type LineageAgent, type SpawnLine } from "./lineage";
import { getState, subscribe, type State } from "./store";

/** The log's last lines read each time: far more than start in 30 seconds. */
const TAIL_LINES = 200;

async function spawnLines(): Promise<SpawnLine[]> {
  if (isPreview()) return [];
  try {
    return parseSpawnLog(await invoke<string[]>("spawn_log_tail", { lines: TAIL_LINES }));
  } catch {
    // Unreadable: no thread-started matches this time.
    return [];
  }
}

const agentsOf = (s: State): LineageAgent[] =>
  Object.values(s.agents).map((a) => ({ id: a.id, worktreeId: a.worktree_id, projectId: s.worktrees[a.worktree_id]?.project_id ?? null }));

/** Mount once. */
export function useLineageRunner() {
  useEffect(() => {
    /** When each agent was first seen this run. Those there at the first
     *  look go by when their status last changed, which for one started
     *  while the app was closed is close to its start. */
    const seen = new Map<string, number>();
    let looked = false;
    let lastAgents: State["agents"] | null = null;
    let running = false;
    let again = false;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const run = async () => {
      const s = getState();
      if (!s.loaded) return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const now = Date.now();
        const first = !looked;
        looked = true;
        for (const a of Object.values(s.agents)) if (!seen.has(a.id)) seen.set(a.id, first ? Math.min(a.status_changed_at || now, now) : now);
        const agents = agentsOf(s);
        // Of that same list: a machine can land while the log is read.
        const partial = !allLanded(s);
        // Another window may have written it since.
        reloadLineage();
        const rec = lineageRecord();
        const lines = needsLog(rec, agents) ? await spawnLines() : null;
        const next = reconcile(lineageRecord(), agents, lines, { now: Date.now(), seenAt: (id) => seen.get(id) ?? now, partial });
        if (!sameRecord(next, lineageRecord())) saveLineage(next);
        // A new agent left to settle: look again once it has.
        if (needsLog(next, agents) && !retry)
          retry = setTimeout(() => {
            retry = null;
            void run();
          }, SETTLE_MS + 200);
      } finally {
        running = false;
        if (again) {
          again = false;
          void run();
        }
      }
    };

    const onChange = () => {
      const { agents, loaded } = getState();
      if (!loaded || agents === lastAgents) return;
      lastAgents = agents;
      void run();
    };
    const off = subscribe(onChange);
    onChange();
    return () => {
      off();
      if (retry) clearTimeout(retry);
    };
  }, []);
}
