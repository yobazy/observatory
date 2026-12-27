// Each machine's settings as the phone's Settings pages show them (S95):
// its desktop prefs, nebula's settings, session health's switches and main
// sync, read from its serve when a page opens. A change shows at once
// (optimistic), goes to every machine it's for, and comes with Undo; a
// machine that refuses gets its value back and a toast says why. The rows,
// their words and what each change writes are shared with the desktop
// (`@shared/nebula/settingsPages`). Free of React Native's views, so the
// tests drive it through the real connections.
import { useSyncExternalStore } from "react";
import { EMPTY_MACHINE, everyWrite, everyValue, outOfStep, projectValue, projectWrite, rowById, labelOf, threadCareOf, threadCareWrite, type MachineSettings, type Write } from "@shared/nebula/settingsPages";
import type { HealthSettings } from "@shared/nebula/sessionHealth";
import { patchOf, type PushPrefKeys } from "@shared/nebula/pushPrefs";
import { conn, ready } from "./conns";
import { errText } from "./hostClient";
import { getApp } from "./store";
import { toast } from "./toast";

let byHost: Record<string, MachineSettings> = {};
const subs = new Set<() => void>();

function put(hostId: string, m: MachineSettings) {
  byHost = { ...byHost, [hostId]: m };
  subs.forEach((f) => f());
}

export const machineOf = (hostId: string): MachineSettings | null => byHost[hostId] ?? null;

/** For the tests: start from nothing. */
export function resetMachineSettings() {
  byHost = {};
}

const nameOf = (hostId: string) => getApp().hosts.find((h) => h.id === hostId)?.name ?? hostId;

/** Read what a machine says now. Parts an older serve doesn't have stay
 *  empty (no session health, no main sync). */
export async function loadMachine(hostId: string): Promise<void> {
  if (!ready(hostId)) return;
  const c = conn(hostId);
  const [prefs, settings, health, sync] = await Promise.all([
    c.invoke<Record<string, unknown>>("read_desktop_prefs").catch(() => null),
    c.invoke<Record<string, unknown>>("read_settings").catch(() => null),
    c.invoke<HealthSettings>("session_health_settings").catch(() => null),
    c.invoke<{ on: boolean; repos: { repo: string; mode: string }[] }>("sync_status", { repos: null }).catch(() => null),
  ]);
  if (!prefs && !settings) return;
  put(hostId, {
    prefs: prefs ?? {},
    settings: settings ?? {},
    health: health ? { idleCompaction: health.idleCompaction, autoContinue: health.autoContinue } : null,
    sync: sync ? { on: sync.on, repos: sync.repos.map((r) => ({ repo: r.repo, mode: r.mode })) } : null,
  });
}

export const loadMachines = (hostIds: string[]) => Promise.all(hostIds.map((id) => loadMachine(id).catch(() => {})));

export function useMachineSettings(): Record<string, MachineSettings> {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => byHost,
  );
}

/** One machine's part of a change: what it writes and how it reads after,
 *  worked out from how it reads when its turn comes. */
type Step = (m: MachineSettings) => { write: Write; next: MachineSettings };

/** Show `step` on a machine at once, send it, and put the machine's value
 *  back if it refuses (with `undo`, the step that puts it back). True when
 *  it took it. */
async function run(hostId: string, step: Step, undo: Step, what: string): Promise<boolean> {
  const { write, next } = step(machineOf(hostId) ?? EMPTY_MACHINE);
  put(hostId, next);
  try {
    await conn(hostId).invoke(write.cmd, write.args);
    return true;
  } catch (e) {
    put(hostId, undo(machineOf(hostId) ?? EMPTY_MACHINE).next);
    toast(`${nameOf(hostId)} didn't change ${what}: ${errText(e)}`, 5_000);
    return false;
  }
}

export interface Change {
  /** The row's label, for the toasts. */
  what: string;
  /** Each machine's step to the new value, and back to the one it had. */
  machines: { hostId: string; to: Step; back: Step }[];
  /** The machines it's for that aren't reached now, by name. */
  missing: string[];
  /** "Standard", for "Care: Standard". */
  label: string;
}

/** Make a change on every machine it's for, at once, with Undo (`undoable`
 *  false for an Undo itself). */
export async function change(c: Change, undoable = true): Promise<void> {
  const done = await Promise.all(c.machines.map((m) => run(m.hostId, m.to, m.back, c.what)));
  const took = c.machines.filter((_, i) => done[i]);
  if (!took.length) return;
  if (!undoable) return toast(`Put back ${c.what}`, 2_400, true);
  // Which machines, once there's more than one paired.
  const where = getApp().hosts.length > 1 ? ` on ${took.map((m) => nameOf(m.hostId)).join(" and ")}` : "";
  const step = outOfStep(c.missing);
  toast(`${c.what}: ${c.label}${where}.${step ? ` ${step}` : ""}`, 4_000, true, {
    label: "Undo",
    run: () => void change({ ...c, machines: took.map((m) => ({ hostId: m.hostId, to: m.back, back: m.to })) }, false),
  });
}

/** Settings › Thread defaults: `id` to `value` on every paired machine reached. */
export function changeEvery(id: string, value: string, hostIds = getApp().hosts.map((h) => h.id)): Promise<void> {
  // A machine not reached, or without the setting (an older serve), keeps its own.
  const was = (h: string) => (ready(h) ? everyValue(id, machineOf(h) ?? EMPTY_MACHINE) : null);
  const reached = hostIds.filter((h) => machineOf(h) && was(h) !== null);
  const machines = reached.map((hostId) => {
    const before = was(hostId)!;
    return { hostId, to: (m: MachineSettings) => everyWrite(id, value, m), back: (m: MachineSettings) => everyWrite(id, before, m) };
  });
  const r = rowById(id);
  return change({ what: r?.label ?? id, machines, missing: hostIds.filter((h) => !reached.includes(h)).map(nameOf), label: labelOf(r, value) });
}

/** A project's row on one machine. */
export function changeProject(hostId: string, repo: string, id: string, value: string): Promise<void> {
  const m = machineOf(hostId) ?? EMPTY_MACHINE;
  const was = projectValue(id, m, repo).value;
  const r = rowById(id);
  const now = Date.now();
  return change({
    what: r?.label ?? id,
    machines: [{ hostId, to: (x) => projectWrite(id, value, repo, x, now), back: (x) => projectWrite(id, was, repo, x, now) }],
    missing: [],
    label: projectValue(id, projectWrite(id, value, repo, m, now).next, repo).shown,
  });
}

/** A thread's care (Quick, Default, Careful), kept in its machine's desktop prefs. */
export function changeThreadCare(hostId: string, agentId: string, value: string, label: string): Promise<void> {
  const was = threadCareOf(machineOf(hostId) ?? EMPTY_MACHINE, agentId);
  return change({
    what: "Care",
    machines: [{ hostId, to: (m) => threadCareWrite(agentId, value, m), back: (m) => threadCareWrite(agentId, was, m) }],
    missing: [],
    label,
  });
}

/** Settings › Notifications (S98): one of a machine's push keys (pushPrefs.ts),
 *  put back to the default by removing it. `label` says the new value. */
export function changePush<K extends keyof PushPrefKeys>(hostId: string, key: K, value: PushPrefKeys[K], what: string, label: string): Promise<void> {
  const was = (machineOf(hostId) ?? EMPTY_MACHINE).prefs[key] as PushPrefKeys[K];
  const step =
    (v: PushPrefKeys[K]): Step =>
    (m) => {
      const patch = patchOf(key, v);
      const prefs: Record<string, unknown> = { ...m.prefs, ...patch.prefs };
      for (const k of patch.removed) delete prefs[k];
      return { write: { cmd: "write_desktop_prefs", args: { prefs: patch.prefs, removed: patch.removed } }, next: { ...m, prefs } };
    };
  return change({ what, machines: [{ hostId, to: step(value), back: step(was) }], missing: [], label });
}
