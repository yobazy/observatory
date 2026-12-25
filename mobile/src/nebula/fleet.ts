// Every paired machine's projects as one list (S69, S75): where each
// machine's projects were cloned from, asked once per project and kept, and
// the projects grouped across machines (projectGroups.ts). The Projects tab,
// New task's "Run on" and Add project use it.
import { useEffect, useMemo } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Host } from "@/api/hosts";
import { conn, errText } from "./client";
import { getApp, liveOf, online, setApp, useApp, type AppState } from "./store";
import { githubSlug, groupProjects, hostOfKey, originKey, type Machine, type Origin, type ProjectGroup } from "./projectGroups";
import type { World } from "./reducer";
import type { Prefs } from "./home";
import { keepEach } from "@/lib/same";
import { shownThreads, type Given } from "@shared/nebula/toParent";

const ORIGINS = "observatory.origins";

let started = false;

/** Read the origins kept from before, once. */
export function startFleet() {
  if (started) return;
  started = true;
  void AsyncStorage.getItem(ORIGINS).then((raw) => {
    const saved = readOrigins(raw);
    setApp((a) => ({ origins: { ...saved, ...a.origins } }));
  });
}

function readOrigins(raw: string | null): Record<string, Origin> {
  try {
    const v: unknown = JSON.parse(raw ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Origin>) : {};
  } catch {
    return {};
  }
}

/** A paired machine as the lists use it: its world, whether it's reached,
 *  and its desktop's prefs. */
export interface HostMachine extends Machine {
  world: World;
  prefs: Prefs;
  taskPriorities?: Record<string, string>;
  /** Its threads whose news went to the thread that started them (given.ts). */
  given?: Given;
}

function shownWorld(w: World, given: Given): World {
  const agents = shownThreads(w.agents, given);
  return agents === w.agents ? w : { ...w, agents };
}

/** Every paired machine, in the list's order, with what the phone knows it has. */
export function machinesOf(s: Pick<AppState, "hosts" | "live"> & Partial<Pick<AppState, "given">>): HostMachine[] {
  return s.hosts.map((h: Host) => {
    const l = liveOf(s, h.id);
    const { from, m: had } = made.get(h.id) ?? {};
    const given = s.given?.[h.id];
    const up = online(s, h.id);
    if (had && had.name === h.name && from === l.world && had.given === given && had.online === up && had.prefs === l.prefs) return had;
    const m: HostMachine = {
      hostId: h.id,
      name: h.name,
      // What went to another agent has nothing unread in it for you.
      world: given?.size ? shownWorld(l.world, given) : l.world,
      given,
      online: up,
      prefs: l.prefs,
      projectPriorities: l.prefs.projectPriorities,
      taskPriorities: l.prefs.taskPriorities,
    };
    made.set(h.id, { from: l.world, m });
    return m;
  });
}

/** Each machine as last made: the same object until something on it changes. */
const made = new Map<string, { from: World; m: HostMachine }>();
let across: HostMachine[] = [];
/** machinesOf, the same list until one of them changes. */
const machinesAcross = (s: AppState) => {
  const now = machinesOf(s);
  if (now.length !== across.length || now.some((m, i) => m !== across[i])) across = now;
  return across;
};

/** Kept across launches, only for the machines still paired. */
function save(origins: Record<string, Origin>) {
  const paired = new Set(getApp().hosts.map((h) => h.id));
  const kept = Object.fromEntries(Object.entries(origins).filter(([k]) => paired.has(hostOfKey(k))));
  return AsyncStorage.setItem(ORIGINS, JSON.stringify(kept));
}

const asking = new Set<string>();
const unsupported = (e: unknown) => /not available on the web/.test(errText(e));

/** Ask a machine where one of its projects was cloned from, once. */
async function askOrigin(hostId: string, projectId: string, path: string) {
  const key = originKey(hostId, projectId);
  if (asking.has(key) || getApp().origins[key]) return;
  asking.add(key);
  try {
    // A server from before S69 has no git_origin: gh's answer alone then.
    let url: string | null = null;
    let old = false;
    try {
      url = await conn(hostId).invoke<string | null>("git_origin", { path });
    } catch (e) {
      if (!unsupported(e)) throw e;
      old = true;
    }
    // GitHub's owner/repo is read from the URL when it's on github.com;
    // otherwise gh may still know it (another host name for GitHub).
    const slug = (old || url) && !(url && githubSlug(url)) ? await conn(hostId).invoke<string | null>("gh_repo_slug", { path }) : null;
    const origins = { ...getApp().origins, [key]: { url: url ?? null, slug: slug ?? null } };
    setApp({ origins });
    // An older server's blank is kept only until the app starts again, so
    // its update is noticed.
    if (!old || slug) void save(origins);
  } catch {
    // The machine went away mid-ask: asked again when it's back.
  } finally {
    asking.delete(key);
  }
}

function askOrigins(machines: Machine[]) {
  for (const m of machines) {
    if (!m.online) continue;
    for (const p of Object.values(m.world.projects)) void askOrigin(m.hostId, p.id, p.repo_path);
  }
}

/** Ask the machines reached now again (pull to refresh on Projects): a
 *  remote added or changed since shows. */
export function forgetOrigins() {
  const live = new Set(machinesOf(getApp()).filter((m) => m.online).map((m) => m.hostId));
  const origins = Object.fromEntries(Object.entries(getApp().origins).filter(([k]) => !live.has(hostOfKey(k))));
  setApp({ origins });
  void save(origins);
  askOrigins(machinesOf(getApp()));
}

/** The paired machines and what each has, kept up to date. */
export function useMachines(): HostMachine[] {
  return useApp(machinesAcross);
}

let grouped: { machines: HostMachine[]; origins: AppState["origins"]; groups: ProjectGroup[] } | null = null;
/** groupProjects, worked out once for everything that shows projects, each
 *  group the same object while it says the same (a thread moving changes none). */
function groupsOf(machines: HostMachine[], origins: AppState["origins"]): ProjectGroup[] {
  if (grouped?.machines !== machines || grouped.origins !== origins)
    grouped = { machines, origins, groups: keepEach(grouped?.groups ?? [], groupProjects(machines, origins), (g) => g.key) as ProjectGroup[] };
  return grouped.groups;
}

/** Every project across the paired machines, one entry however many
 *  machines have it, with its locations (groupProjects). Asks each reached
 *  machine for the origins it hasn't told yet. */
export function useProjectGroups(): ProjectGroup[] {
  const machines = useMachines();
  const origins = useApp((s) => s.origins);
  useEffect(() => askOrigins(machines), [machines]);
  return useMemo(() => groupsOf(machines, origins), [machines, origins]);
}

/** Where something runs unless you pick (New task, Add project): `prefer`
 *  (the machine the ⋯ was on) when it's paired, else the last used, else the
 *  first reached, else the first paired. */
export function defaultHost(s: Pick<AppState, "hosts" | "live" | "lastHost">, prefer?: string | null): string | null {
  const paired = (id: string | null | undefined) => !!id && s.hosts.some((h) => h.id === id);
  if (paired(prefer)) return prefer!;
  if (paired(s.lastHost)) return s.lastHost;
  return (s.hosts.find((h) => online(s, h.id)) ?? s.hosts[0])?.id ?? null;
}
