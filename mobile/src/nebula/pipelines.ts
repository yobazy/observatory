// Failing n8n pipelines on the phone (S148): each paired machine's own n8n,
// read from its serve (`n8n_instances`, `n8n_snapshot`, `n8n_dismissed`)
// while the app is in front, and what needs you worked out by home.ts's
// pipelineRows. Retry and Dismiss go back to that machine, which keeps the
// dismissals so its web view agrees. A machine whose serve is older than
// S148 answers with an error, and has no pipelines.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { isOnline } from "@shared/hub/fleet";
import { dismiss, readDismissed, type Dismissed } from "@shared/nebula/pipelineFailures";
import type { N8nInstance, N8nSnapshot } from "@shared/nebula/n8nTypes";
import { conn, errText } from "./client";
import { getApp, useApp } from "./store";
import { pipelineRows, type MachinePipelines, type PipelineRow } from "./home";
import { toast } from "./toast";

/** How often each machine's n8n is asked while the app is in front. */
const EVERY_MS = 30_000;

let byHost: Record<string, MachinePipelines> = {};
const subs = new Set<() => void>();
const onChange = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
function set(hostId: string, m: MachinePipelines | null) {
  const { [hostId]: _old, ...rest } = byHost;
  byHost = m ? { ...rest, [hostId]: m } : rest;
  subs.forEach((f) => f());
}

/** Read one machine's n8n: its instance, last read and dismissals. */
async function readHost(hostId: string, hostName: string) {
  const c = conn(hostId);
  const list = await c.invoke<N8nInstance[]>("n8n_instances").catch(() => null);
  const instance = list?.[0];
  if (!instance) return set(hostId, null);
  const [snapshot, dismissed] = await Promise.all([
    c.invoke<N8nSnapshot | null>("n8n_snapshot", { id: instance.id }).catch(() => byHost[hostId]?.snapshot ?? null),
    c.invoke<unknown>("n8n_dismissed", { id: instance.id }).then(
      (d) => readDismissed(JSON.stringify(d)),
      () => byHost[hostId]?.dismissed ?? {},
    ),
  ]);
  set(hostId, { hostId, hostName, instance, snapshot, dismissed });
}

function readAll() {
  const s = getApp();
  for (const h of s.hosts) if (isOnline(s.live[h.id])) void readHost(h.id, h.name);
}

/** Mount once: reads each machine's n8n now, every 30 s, and on coming back
 *  to the front. */
export function usePipelinesFeed() {
  const online = useApp((s) => s.hosts.filter((h) => isOnline(s.live[h.id])).map((h) => h.id).join(","));
  useEffect(() => {
    readAll();
    let t = setInterval(readAll, EVERY_MS);
    const sub = AppState.addEventListener("change", (st) => {
      clearInterval(t);
      if (st !== "active") return;
      readAll();
      t = setInterval(readAll, EVERY_MS);
    });
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [online]);
}

/** What needs you on every machine's n8n. */
export function usePipelineRows(): PipelineRow[] {
  const m = useSyncExternalStore(onChange, () => byHost, () => byHost);
  return useMemo(() => pipelineRows(Object.values(m)), [m]);
}

/** Retry a row's failed run on its machine; its row goes once it succeeds. */
export async function retryPipeline(row: PipelineRow) {
  try {
    await conn(row.hostId).invoke("n8n_retry", { id: row.instanceId, executionId: row.failure.latestId });
    toast(`Retrying ${row.failure.name}`, 2_400, true);
    setTimeout(() => void readHost(row.hostId, row.hostName), 3_000);
  } catch (e) {
    toast(`Couldn't retry ${row.failure.name}. ${errText(e)}`);
  }
}

/** Hide a row until its workflow fails again, here and on that machine. */
export async function dismissPipeline(row: PipelineRow) {
  const m = byHost[row.hostId];
  if (m) set(row.hostId, { ...m, dismissed: dismiss(m.dismissed, row.failure.workflowId, row.failure.latestId) });
  try {
    const d = await conn(row.hostId).invoke<Dismissed>("n8n_dismiss", {
      id: row.instanceId,
      workflowId: row.failure.workflowId,
      executionId: row.failure.latestId,
    });
    const now = byHost[row.hostId];
    if (now) set(row.hostId, { ...now, dismissed: readDismissed(JSON.stringify(d)) });
  } catch (e) {
    toast(`Couldn't dismiss it on ${row.hostName}. ${errText(e)}`);
  }
}
