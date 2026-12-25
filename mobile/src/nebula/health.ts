// Session health on the phone (S85): every paired machine's threads' context,
// idle compactions and auto-continue, from its `threads_health` when its
// world arrives and its `observatory://health` event after; each machine's
// two switches; the per-thread "Don't". The machine decides and acts (its
// serve, with the laptop closed too); the phone shows it and passes the
// switches on. Keyed by machine, as thread ids mean something only on their
// own. Free of React Native's views, so the shapes stay testable.
import { useMemo } from "react";
import { threadKey } from "@shared/nebula/projectThreads";
import type { FleetSocket } from "@shared/hub/fleet";
import { HEALTH_EVENT, withHealth, type HealthSettings, type ThreadHealth } from "@shared/nebula/sessionHealth";
import { useGated } from "./asleep";

/** What a machine answers with (HostClient's, or a fake's). */
type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

interface HostHealth {
  threads: Record<string, ThreadHealth>;
  settings: HealthSettings | null;
}

const EMPTY: HostHealth = { threads: {}, settings: null };
let byHost: Record<string, HostHealth> = {};
const subs = new Set<() => void>();
const invokers = new Map<string, Invoke>();

const of = (hostId: string) => byHost[hostId] ?? EMPTY;
function put(hostId: string, change: Partial<HostHealth>) {
  byHost = { ...byHost, [hostId]: { ...of(hostId), ...change } };
  subs.forEach((f) => f());
}

/** Read everything a machine says (each fresh world). An older machine
 *  without the commands has nothing to show. */
export async function loadHealth(hostId: string) {
  const ask = invokers.get(hostId);
  if (!ask) return;
  const [all, settings] = await Promise.all([
    ask<ThreadHealth[]>("threads_health", { agents: null }).catch(() => null),
    ask<HealthSettings>("session_health_settings").catch(() => null),
  ]);
  if (all) put(hostId, { threads: Object.fromEntries(all.map((h) => [h.agent, h])) });
  if (settings) put(hostId, { settings });
}

/** Hear a machine's socket (conns.ts wires each one it makes). */
export function wireHealth(hostId: string, s: FleetSocket, ask: Invoke): () => void {
  invokers.set(hostId, ask);
  return s.on(HEALTH_EVENT, (p) => put(hostId, { threads: withHealth(of(hostId).threads, p as ThreadHealth) }));
}

const listen = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
const useAll = () => useGated(listen, () => byHost);

export const useThreadHealth = (hostId: string, agentId: string | undefined): ThreadHealth | null => {
  // Only this thread's: another's context growing draws nothing here.
  const pick = () => (agentId ? (byHost[hostId]?.threads[agentId] ?? null) : null);
  return useGated(listen, pick);
};

const stopped = (t: ThreadHealth | undefined): boolean => !!t && (!!t.limit || (!!t.continue && t.continue.state !== "sent"));

/** Threads stopped at a usage limit on every machine, by threadKey: those
 *  whose log ends on one, or (an older machine) whose auto-continue hasn't
 *  gone yet (scheduled, or off). Tasks' Stopped (S96). */
export function useLimited(): ReadonlySet<string> {
  // As a string, so it's the same set until a thread joins or leaves it.
  const pick = () =>
    Object.entries(byHost)
      .flatMap(([hostId, h]) => Object.values(h.threads).flatMap((t) => (stopped(t) ? [threadKey(hostId, t.agent)] : [])))
      .join("\n");
  const keys = useGated(listen, pick);
  return useMemo(() => new Set(keys ? keys.split("\n") : []), [keys]);
}

/** One thread is stopped at a usage limit, as useLimited has it. */
export function useAtLimit(hostId: string | undefined, agentId: string): boolean {
  const pick = () => stopped(hostId ? byHost[hostId]?.threads[agentId] : undefined);
  return useGated(listen, pick);
}

/** Each machine's switches, by host id (null until it says). */
export function useHealthSettings(): Record<string, HealthSettings | null> {
  const all = useAll();
  return Object.fromEntries(Object.entries(all).map(([id, h]) => [id, h.settings]));
}

/** "Don't auto-continue" this thread, or let it again; "don't compact" it.
 *  Shown at once (S95), and put back if the machine refuses. */
export async function setThreadHealth(hostId: string, agent: string, patch: { noCompact?: boolean; noContinue?: boolean }) {
  const ask = invokers.get(hostId);
  if (!ask) throw new Error("That machine isn't reached.");
  const was = of(hostId).threads[agent];
  const base: ThreadHealth = was ?? { agent, context: null, compactions: [], continue: null, noCompact: false, noContinue: false };
  const shown = { ...base, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
  put(hostId, { threads: { ...of(hostId).threads, [agent]: shown } });
  try {
    const h = await ask<ThreadHealth>("set_thread_health", { agent, noCompact: patch.noCompact ?? null, noContinue: patch.noContinue ?? null });
    put(hostId, { threads: withHealth(of(hostId).threads, h) });
  } catch (e) {
    const threads = { ...of(hostId).threads };
    if (threads[agent] === shown) {
      if (was) threads[agent] = was;
      else delete threads[agent];
      put(hostId, { threads });
    }
    throw e;
  }
}

/** One thread's health as this phone knows it (its sheet's switches). */
export const threadHealthOf = (hostId: string, agent: string): ThreadHealth | null => of(hostId).threads[agent] ?? null;

/** Settings › Sessions: a machine's switches. */
export async function setHealthSettings(hostId: string, patch: { idleCompaction?: boolean; autoContinue?: boolean }) {
  const ask = invokers.get(hostId);
  if (!ask) throw new Error("That machine isn't reached.");
  const settings = await ask<HealthSettings>("set_session_health", {
    idleCompaction: patch.idleCompaction ?? null,
    autoContinue: patch.autoContinue ?? null,
  });
  put(hostId, { settings });
}
