// The assistant on the phone (S97): which machine's thread the Chat tab
// shows (assistant.ts, shared, by its folder; the machine whose serve has
// it on first), what each serve says of it (`assistant_status`, read with
// the prefs on each fresh world), turning it on at one machine and off at
// the rest (Settings), and telling its home what the other machines have,
// for its context file (`assistant_note_machines`), since its serve sees
// only its own daemon.
import { useEffect, useMemo, useRef } from "react";
import type { Agent } from "@shared/nebula/types";
import { contextMachines, findAssistant, type AssistantAt } from "@shared/nebula/assistant";
import { TOP_PET, type LeadEntry } from "@shared/nebula/leadChat";
import { upNext, type Task } from "@shared/nebula/taskStates";
import { localDay } from "@shared/nebula/ideaList";
import { ideaMachinesOf } from "./taskView";
import { useMachines } from "./fleet";
import { conn, ready } from "./conns";
import { getApp, setLive, useApp } from "./store";
import { homeWrite, readAssistantStatus, type AssistantStatus } from "./assistantStatus";

export { readAssistantStatus, type AssistantStatus };

/** Ask a machine again (after Settings changes it). */
export async function loadAssistant(hostId: string): Promise<void> {
  if (!ready(hostId)) return;
  const st = await conn(hostId)
    .invoke<unknown>("assistant_status")
    .catch(() => null);
  const live = getApp().live[hostId];
  if (live) setLive(hostId, { prefs: { ...live.prefs, assistant: readAssistantStatus(st) } });
}

/** The assistant as a lead, so its chat is the lead chat (S77): the jaguar,
 *  as the Mac's corner pet (S158). */
export function assistantLead(agent: Agent): LeadEntry {
  return {
    agentId: agent.id,
    projectId: null,
    title: "Assistant",
    name: "Assistant",
    model: agent.model ?? "",
    pet: TOP_PET,
    acts: false,
    level: null,
    machine: null,
    listedAs: null,
    where: null,
  };
}

export interface AssistantView {
  /** Its thread, on its machine, once there is one. */
  at: AssistantAt | null;
  /** The machine set as its home: the one whose serve has it on. */
  home: { hostId: string; name: string; status: AssistantStatus } | null;
  /** What each machine's serve says; null from an older one, undefined before it answers. */
  statuses: Record<string, AssistantStatus | null | undefined>;
}

export function useAssistant(): AssistantView {
  const machines = useMachines();
  const hosts = useApp((s) => s.hosts);
  // As a string, so the store hands back the same value until one changes.
  const key = useApp((s) => JSON.stringify(Object.fromEntries(hosts.map((h) => [h.id, s.live[h.id]?.prefs.assistant]))));
  const stable = useMemo(() => JSON.parse(key) as Record<string, AssistantStatus | null | undefined>, [key]);
  return useMemo(() => {
    const h = hosts.find((x) => stable[x.id]?.on);
    // Turned off everywhere that knows of it: no chat, whatever thread is left.
    const off = !h && hosts.some((x) => stable[x.id]);
    const at = off ? null : findAssistant(machines.filter((m) => !h || m.hostId === h.id).map((m) => ({ hostId: m.hostId, world: m.world, on: !!stable[m.hostId]?.on })));
    return { at, home: h ? { hostId: h.id, name: h.name, status: stable[h.id]! } : null, statuses: stable };
  }, [machines, hosts, stable]);
}

/** Turn it on at `hostId` and off at every other machine that answers
 *  (null: off everywhere). Answers the machines that refused. */
export async function setAssistantHome(hostId: string | null): Promise<string[]> {
  const failed: string[] = [];
  const home = getApp().hosts.find((h) => h.id === hostId)?.name ?? null;
  await Promise.all(
    getApp().hosts.map(async (h) => {
      if (!ready(h.id) || getApp().live[h.id]?.prefs.assistant === null) return;
      try {
        await conn(h.id).invoke("write_desktop_prefs", homeWrite(h.id === hostId, home));
        await loadAssistant(h.id);
      } catch {
        failed.push(h.name);
      }
    }),
  );
  return failed;
}

/** Tell each other machine where the assistant lives when its prefs don't
 *  say (pc on by default, a Mac never told): once a session each. */
export function useHomeKnown(home: { hostId: string; name: string } | null, statuses: Record<string, AssistantStatus | null | undefined>) {
  const told = useRef(new Set<string>());
  useEffect(() => {
    if (!home) return;
    for (const h of getApp().hosts) {
      const st = statuses[h.id];
      const key = `${h.id}:${home.name}`;
      if (h.id === home.hostId || !st || st.home === home.name || told.current.has(key) || !ready(h.id)) continue;
      told.current.add(key);
      void conn(h.id)
        .invoke("write_desktop_prefs", { prefs: { assistantHome: home.name }, removed: [] })
        .then(() => loadAssistant(h.id))
        .catch(() => told.current.delete(key));
    }
  }, [home, statuses]);
}

/** How often its home hears what the other machines have. */
const NOTE_EVERY_MS = 60_000;

/** Tell the assistant's home what the other machines have, when it
 *  changes, at most once a minute, while the phone is open. */
export function useNoteMachines(homeId: string | null, tasks: readonly Task[], now: number) {
  const machines = useMachines();
  const last = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  const others = useMemo(
    () => {
      if (!homeId) return [];
      const loaded = machines.filter((m) => m.world.loaded);
      // S98: each one's best-scored idea, for the home's morning brief.
      const day = localDay(new Date(now));
      const topOf = (name: string) => {
        const n = upNext(ideaMachinesOf(loaded.filter((m) => m.name === name)), day, 1)[0];
        return n ? { text: n.idea.text, project: n.project?.name ?? null, score: n.score.score } : null;
      };
      return contextMachines(loaded, tasks, homeId, now).map((m) => ({ ...m, seenAt: 0, top: topOf(m.name) }));
    },
    [homeId, machines, tasks, now],
  );
  useEffect(() => {
    if (!homeId || !others.length) return;
    const key = JSON.stringify(others);
    if (key === last.current.key) return;
    const send = () => {
      if (!ready(homeId)) return;
      const t = Date.now();
      last.current = { key, at: t };
      void conn(homeId)
        .invoke("assistant_note_machines", { machines: others.map((m) => ({ ...m, seenAt: t })) })
        .catch(() => {});
    };
    const wait = last.current.at + NOTE_EVERY_MS - Date.now();
    if (wait <= 0) return send();
    const t = setTimeout(send, wait);
    return () => clearTimeout(t);
  }, [homeId, others]);
}
