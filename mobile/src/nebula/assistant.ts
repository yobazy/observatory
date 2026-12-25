// The assistant on the phone (S97): which machine's thread the Chat tab
// shows (assistant.ts, shared, by its folder; the machine whose serve has
// it on first), what each serve says of it (`assistant_status`, read with
// the prefs on each fresh world), turning it on at one machine and off at
// the rest (Settings), and telling its home what the other machines have,
// for its context file (`assistant_note_machines`), since its serve sees
// only its own daemon.
import { useEffect, useMemo, useRef } from "react";
import type { Agent } from "@shared/nebula/types";
import { askedOf, contextMachines, findAssistant, type AssistantAt, type LeadAsks } from "@shared/nebula/assistant";
import { TOP_PET, type LeadEntry } from "@shared/nebula/leadChat";
import { upNext, type Task } from "@shared/nebula/taskStates";
import { localDay } from "@shared/nebula/ideaList";
import { moveAssistant, type Home } from "@shared/nebula/assistantMove";
import { keepTelling, lostTouch, nothingTold } from "@shared/nebula/tellAssistant";
import type { Decision } from "@shared/nebula/waiting";
import { ideaMachinesOf } from "./taskView";
import { machinesOf, useMachines } from "./fleet";
import { conn, ready } from "./conns";
import { getApp, setLive, useApp } from "./store";
import { isOnline } from "@shared/hub/fleet";
import { homeOf, saysOn } from "./assistantHome";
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
  at: Omit<AssistantAt, "project"> | null;
  /** The machine set as its home: the one whose serve has it on. */
  home: { hostId: string; name: string; status: AssistantStatus } | null;
  /** What each machine's serve says; null from an older one, undefined before it answers. */
  statuses: Record<string, AssistantStatus | null | undefined>;
}

export function useAssistant(): AssistantView {
  const hosts = useApp((s) => s.hosts);
  // As strings, so the store hands back the same value until one changes:
  // this is read by the screen the whole chat is on.
  const key = useApp((s) => JSON.stringify(Object.fromEntries(hosts.map((h) => [h.id, s.live[h.id]?.prefs.assistant]))));
  const stable = useMemo(() => JSON.parse(key) as Record<string, AssistantStatus | null | undefined>, [key]);
  const online = useApp((s) => hosts.filter((h) => isOnline(s.live[h.id])).map((h) => h.id).join("\n"));
  const h = useMemo(() => {
    const up = online.split("\n");
    return saysOn(hosts, stable, (id) => up.includes(id));
  }, [hosts, stable, online]);
  // Turned off everywhere that knows of it: no chat, whatever thread is left.
  const off = !h && hosts.some((x) => stable[x.id]);
  const where = useApp((s) => {
    const found = off ? null : findAssistant(machinesOf(s).filter((m) => !h || m.hostId === h.id).map((m) => ({ hostId: m.hostId, world: m.world, on: !!stable[m.hostId]?.on })));
    return found ? `${found.hostId}\n${found.agent.id}` : null;
  });
  const [hostId, id] = where?.split("\n") ?? [];
  const agent = useApp((s) => (hostId ? s.live[hostId]?.world.agents[id] : undefined));
  return useMemo(
    () => ({ at: agent ? { hostId, agent } : null, home: h ? { hostId: h.id, name: h.name, status: stable[h.id]! } : null, statuses: stable }),
    [hostId, agent, h, stable],
  );
}

/** Move it to `hostId` (null: off everywhere) as the Mac does: the old home
 *  stops first, and goes on if the new one can't be told. Nobody is told
 *  anything when the new one is out of reach. Answers what to say of it. */
export async function setAssistantHome(hostId: string | null): Promise<{ ok: boolean; say: string }> {
  const { hosts } = getApp();
  const at = (name: string) => hosts.find((h) => h.name === name)!;
  const status = (id: string) => getApp().live[id]?.prefs.assistant;
  const to = hosts.find((h) => h.id === hostId);
  if (to && !ready(to.id)) return { ok: false, say: `${to.name} can't be reached, so nothing changed` };
  // One that's away can still run it: it's then said to.
  const from = homeOf(hosts, Object.fromEntries(hosts.map((h) => [h.id, status(h.id)])), ready);
  // So can one a move before this couldn't tell.
  const away = hosts.filter((h) => h !== to && !ready(h.id) && (h === from || status(h.id)?.on)).map((h) => h.name);
  const home = (name: string | undefined): Home => (name ? { machine: name } : "off");
  const moved = await moveAssistant(home(from?.name), home(to?.name), {
    // An older serve knows nothing of it.
    machines: hosts.filter((h) => h === from || status(h.id) !== null).map((h) => h.name),
    up: (name) => ready(at(name).id),
    tell: async (name, keeps, lives) => {
      await conn(at(name).id).invoke("write_desktop_prefs", homeWrite(keeps, typeof lives === "object" ? lives.machine : null));
      await loadAssistant(at(name).id);
    },
    save: async () => {},
  });
  if (moved.lost) return { ok: false, say: `Couldn't move it, and ${moved.lost} dropped out. Pick where it lives again` };
  if (!moved.ok) return { ok: false, say: `Couldn't move it, so it stays ${from ? `on ${from.name}` : "off"}` };
  const left = [...new Set([...moved.left, ...away])];
  if (left.length) return { ok: true, say: `${left.join(" and ")} can't be reached and may still run it, or take it back` };
  return { ok: true, say: to ? `The assistant lives on ${to.name} now` : "The assistant is off" };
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
 *  until it's been read, when a thread that asks would be told as done;
 *  `leads`: what the projects' leads have open, the same. */
export function useNoteMachines(homeId: string | null, tasks: readonly Task[], decisions: readonly Decision[] | null, leads: readonly LeadAsks[] | null, now: number) {
  const machines = useMachines();
  const up = !!homeId && !!machines.find((m) => m.hostId === homeId)?.online;
  const told = useRef(nothingTold());
  const others = useMemo(() => {
    if (!homeId || !decisions || !leads) return [];
    const reached = machines.filter((m) => m.online);
    // S98: each one's best-scored idea, for the home's morning brief.
    const day = localDay(new Date(now));
    const topOf = (name: string) => {
      const n = upNext(ideaMachinesOf(reached.filter((m) => m.name === name)), day, 1)[0];
      return n ? { text: n.idea.text, project: n.project?.name ?? null, score: n.score.score } : null;
    };
    const asks = new Map(decisions.map((d) => [d.key, askedOf(d.w)]));
    return contextMachines(reached, tasks, homeId, now, asks, leads).map((m) => ({ ...m, seenAt: 0, top: topOf(m.name) }));
  }, [homeId, machines, tasks, decisions, leads, now]);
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
