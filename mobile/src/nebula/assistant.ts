// The assistant on the phone (S97): which machine's thread the Chat tab
// shows (assistant.ts, shared, by its folder; the machine whose serve has
// it on first), what each serve says of it (`assistant_status`, read with
// the prefs on each fresh world), turning it on at one machine and off at
// the rest (Settings), and telling its home what the other machines have,
// for its context file (`assistant_note_machines`), since its serve sees
// only its own daemon.
import { useEffect, useMemo, useRef } from "react";
import type { Agent } from "@shared/nebula/types";
import { askedOf, contextMachines, findAssistant, type AssistantAt } from "@shared/nebula/assistant";
import { TOP_PET, type LeadEntry } from "@shared/nebula/leadChat";
import { upNext, type Task } from "@shared/nebula/taskStates";
import { localDay } from "@shared/nebula/ideaList";
import { keepTelling, lostTouch, nothingTold } from "@shared/nebula/tellAssistant";
import type { Decision } from "@shared/nebula/waiting";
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
 *  (null: off everywhere), the others first so two never run at once.
 *  Answers the machines that refused, or that had it on and can't be reached:
 *  one of those may take it back. */
export async function setAssistantHome(hostId: string | null): Promise<string[]> {
  const failed: string[] = [];
  const home = getApp().hosts.find((h) => h.id === hostId)?.name ?? null;
  const tell = async (hosts: ReturnType<typeof getApp>["hosts"]) => {
    for (const h of hosts) {
      const was = getApp().live[h.id]?.prefs.assistant;
      if (was === null) continue;
      if (!ready(h.id)) {
        if (was?.on || h.id === hostId) failed.push(h.name);
        continue;
      }
      try {
        await conn(h.id).invoke("write_desktop_prefs", homeWrite(h.id === hostId, home));
        await loadAssistant(h.id);
      } catch {
        failed.push(h.name);
      }
    }
  };
  await tell(getApp().hosts.filter((h) => h.id !== hostId));
  // One that's there and wouldn't stop still runs it.
  if (!getApp().hosts.some((h) => h.id !== hostId && failed.includes(h.name) && ready(h.id) && getApp().live[h.id]?.prefs.assistant?.on)) await tell(getApp().hosts.filter((h) => h.id === hostId));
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

/** Tell the assistant's home what the other machines have, while the phone
 *  is open: when it changes, after a reconnect and every ten minutes
 *  (tellAssistant.ts). Only of the ones reached now: what's kept here of
 *  another is as old as when it went. `decisions`: what waits on you, or null
 *  until it's been read, when a thread that asks would be told as done. */
export function useNoteMachines(homeId: string | null, tasks: readonly Task[], decisions: readonly Decision[] | null, now: number) {
  const machines = useMachines();
  const up = !!homeId && !!machines.find((m) => m.hostId === homeId)?.online;
  const told = useRef(nothingTold());
  const others = useMemo(() => {
    if (!homeId || !decisions) return [];
    const reached = machines.filter((m) => m.online);
    // S98: each one's best-scored idea, for the home's morning brief.
    const day = localDay(new Date(now));
    const topOf = (name: string) => {
      const n = upNext(ideaMachinesOf(reached.filter((m) => m.name === name)), day, 1)[0];
      return n ? { text: n.idea.text, project: n.project?.name ?? null, score: n.score.score } : null;
    };
    const asks = new Map(decisions.map((d) => [d.key, askedOf(d.w)]));
    return contextMachines(reached, tasks, homeId, now, asks).map((m) => ({ ...m, seenAt: 0, top: topOf(m.name) }));
  }, [homeId, machines, tasks, decisions, now]);
  // The same words are the same note, whatever made them again.
  const key = JSON.stringify([homeId, others]);
  const latest = useRef(others);
  latest.current = others;
  useEffect(() => {
    if (!homeId || !up) return lostTouch(told.current);
    if (!latest.current.length) return;
    return keepTelling(told.current, key, (at) => conn(homeId).invoke("assistant_note_machines", { machines: latest.current.map((m) => ({ ...m, seenAt: at })) }));
  }, [homeId, up, key]);
}
