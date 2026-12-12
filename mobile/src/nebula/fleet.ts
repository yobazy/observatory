// Every paired machine at once (S69): the quiet connections to the machines
// the app isn't on (quiet.ts), kept in step with the machine list and paused
// in the background, and where each machine's projects were cloned from,
// asked once per project and kept. `useProjectGroups()` is the projects as
// one list across machines; New task's "Run on" (S70) uses it too.
import { useEffect, useMemo } from "react";
import { AppState as RNAppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { HubSocket } from "@/api/socket";
import { authHeaders, socketFor } from "@/api/api";
import type { Host } from "@/api/hosts";
import { errText, invoke, openWs } from "./client";
import { Quiet, remoteOnline } from "./quiet";
import { EMPTY } from "./reducer";
import { getApp, setApp, subscribe, useApp, type AppState } from "./store";
import { githubSlug, groupProjects, hostOfKey, originKey, type Machine, type Origin, type ProjectGroup } from "./projectGroups";

const ORIGINS = "observatory.origins";

const quiet = new Quiet(
  (h) => new HubSocket(socketFor(h), authHeaders(h), openWs),
  (remotes) => setApp({ remotes }),
);

let started = false;

/** Keep a quiet connection to each machine the app isn't on, from now on. */
export function startFleet() {
  if (started) return;
  started = true;
  let was = "";
  const sync = () => {
    const { hosts, host } = getApp();
    const now = JSON.stringify([host?.id ?? null, hosts.map((h) => [h.id, h.address, h.token, !!h.sameOrigin])]);
    if (now === was) return;
    was = now;
    quiet.sync(hosts, host?.id ?? null);
  };
  subscribe(sync);
  sync();
  // No sockets held open for a phone in a pocket: they close in the
  // background and come back with the app ("inactive", the app switcher
  // passing over it, isn't background).
  RNAppState.addEventListener("change", (s) => {
    if (s === "background") quiet.pause();
    else if (s === "active") quiet.resume();
  });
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

/** A command on a paired machine: the main socket for the current one, its
 *  quiet connection for any other. */
export function invokeOn<T>(hostId: string, cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  return hostId === getApp().host?.id ? invoke<T>(cmd, args) : quiet.invoke<T>(hostId, cmd, args);
}

/** Every paired machine with the projects the phone knows it has: the
 *  current one's from the main socket, the others' from their quiet ones. */
export function machinesOf(s: Pick<AppState, "hosts" | "host" | "world" | "socket" | "remotes">): Machine[] {
  return s.hosts.map((h: Host) =>
    h.id === s.host?.id
      ? { hostId: h.id, name: h.name, world: s.world, current: true, online: s.socket === "up" && s.world.loaded && s.world.link.state === "connected" }
      : { hostId: h.id, name: h.name, world: s.remotes[h.id]?.world ?? EMPTY, current: false, online: remoteOnline(s.remotes[h.id]) },
  );
}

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
      url = await invokeOn<string | null>(hostId, "git_origin", { path });
    } catch (e) {
      if (!unsupported(e)) throw e;
      old = true;
    }
    // GitHub's owner/repo is read from the URL when it's on github.com;
    // otherwise gh may still know it (another host name for GitHub).
    const slug = (old || url) && !(url && githubSlug(url)) ? await invokeOn<string | null>(hostId, "gh_repo_slug", { path }) : null;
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
export function useMachines(): Machine[] {
  const hosts = useApp((s) => s.hosts);
  const host = useApp((s) => s.host);
  const world = useApp((s) => s.world);
  const socket = useApp((s) => s.socket);
  const remotes = useApp((s) => s.remotes);
  return useMemo(() => machinesOf({ hosts, host, world, socket, remotes }), [hosts, host, world, socket, remotes]);
}

/** Every project across the paired machines, one entry however many
 *  machines have it, with its locations (groupProjects). Asks each reached
 *  machine for the origins it hasn't told yet. */
export function useProjectGroups(): ProjectGroup[] {
  const machines = useMachines();
  const origins = useApp((s) => s.origins);
  useEffect(() => askOrigins(machines), [machines]);
  return useMemo(() => groupProjects(machines, origins), [machines, origins]);
}
