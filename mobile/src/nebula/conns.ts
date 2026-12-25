// Every paired machine at once (S75): a full connection to each (the shared
// Fleet's socket, world and backoff, and a HostClient for its requests and
// terminals), kept in step with the machine list, all closed in the
// background and back with the app. Screens talk to one machine with
// `conn(hostId)`. Free of React Native: boot.ts hands in the real sockets
// and /hello, the tests fakes.
import type { Host } from "@/api/hosts";
import type { Hello } from "@/api/api";
import { Fleet, isOnline, type FleetSocket, type Live } from "@shared/hub/fleet";
import { HostClient } from "./hostClient";
import { getApp, liveOf, NO_LIVE, setApp, setLive, subscribe, type HostLive } from "./store";
import type { Prefs } from "./home";
import type { Idea } from "@shared/nebula/ideaList";
import { readRoster, readTopLead } from "./leads";
import { loadHealth, wireHealth } from "./health";
import { syncAway, wireAway } from "./awaySync";
import { hearAsk } from "@shared/nebula/appAsks";
import { APP_EVENT } from "@shared/nebula/appDrive";
import { readAssistantStatus } from "./assistantStatus";

export interface ConnDeps {
  make(host: Host): FleetSocket;
  /** `GET /hello` on that machine. */
  hello(host: Host): Promise<Hello>;
  /** It answered /hello (to keep the machine's own name with the host). */
  onHello?(host: Host, hello: Hello): void;
  now?(): number;
}

export interface Conns {
  sync(hosts: Host[]): void;
  pause(): void;
  resume(): void;
  retryNow(hostId?: string): void;
  refresh(hostId: string): Promise<void>;
  conn(hostId: string): HostClient;
  stopAll(): void;
}

/** The desktop's prefs the phone uses: priorities (so it orders as the Mac
 *  does), quick commands, project icons and colours, where new projects
 *  go (S88), its ideas and their projects' Reach (S96's Up next), and its
 *  leads (S77:
 *  the top lead from the prefs, the rest from `lead_roster`), so their
 *  threads show as their projects' chats. */
export function prefsOf(raw: Record<string, unknown> | null, roster: unknown = null): Prefs {
  if (!raw) return {};
  return {
    topLead: readTopLead(raw.topLead),
    leadRoster: readRoster(roster),
    taskPriorities: (raw.taskPriorities as Record<string, string>) ?? undefined,
    projectPriorities: (raw.projectPriorities as Record<string, string>) ?? undefined,
    quickCommands: raw.quickCommands,
    projectIcons: (raw.projectIcons as Prefs["projectIcons"]) ?? undefined,
    projectColors: (raw.projectColors as Record<string, string>) ?? undefined,
    projectsFolder: typeof raw.projectsFolder === "string" ? raw.projectsFolder : undefined,
    ideas: Array.isArray(raw.ideas) ? (raw.ideas as Idea[]).filter((i) => !!i && typeof i.id === "string" && typeof i.text === "string") : undefined,
    projectReach: raw.projectReach && typeof raw.projectReach === "object" ? (raw.projectReach as Record<string, number>) : undefined,
  };
}

export function createConns(deps: ConnDeps): Conns {
  const clients = new Map<string, HostClient>();
  const clientOf = (id: string) => {
    let c = clients.get(id);
    if (!c) clients.set(id, (c = new HostClient(id, () => fleet.socket(id))));
    return c;
  };
  const fleet: Fleet<Host> = new Fleet<Host>({
    make: deps.make,
    now: deps.now,
    onChange: (fl: Record<string, Live>) =>
      setApp((a) => ({
        // A machine nothing changed on stays the very same object, so only
        // what shows the one that did draws again.
        live: Object.fromEntries(
          Object.entries(fl).map(([id, l]): [string, HostLive] => {
            const was = a.live[id];
            const still = was && was.world === l.world && was.socket === l.socket && was.reason === l.reason && was.downSince === l.downSince;
            return [id, still ? was : { ...liveOf(a, id), ...l }];
          }),
        ),
      })),
    wire: (host, s) => {
      const c = clientOf(host.id);
      // Session health (S85): its threads' context, compactions, auto-continue.
      const offHealth = wireHealth(host.id, s, (cmd, args) => c.invoke(cmd, args));
      // What's put away on its threads, here and there.
      const offAway = wireAway(host.id, s);
      const offWire = c.wire(s, () => {
        void loadHealth(host.id);
        void syncAway(host.id);
        // Each fresh world: its desktop's prefs again (they may have changed).
        void Promise.all([
          c.invoke<Record<string, unknown>>("read_desktop_prefs").catch(() => null),
          c.invoke<unknown>("lead_roster").catch(() => null),
        ]).then(([raw, roster]) => raw && setLive(host.id, { prefs: { ...prefsOf(raw, roster), assistant: liveOf(getApp(), host.id).prefs.assistant } }));
        // S97: what its serve says of the assistant, kept with the prefs.
        void c
          .invoke<unknown>("assistant_status")
          .catch(() => null)
          .then((st) => getApp().hosts.some((x) => x.id === host.id) && setLive(host.id, { prefs: { ...liveOf(getApp(), host.id).prefs, assistant: readAssistantStatus(st) } }));
      });
      // The assistant, asking this app to go somewhere (S175).
      const offAsks = s.on(APP_EVENT, (p) => hearAsk(host.id, p));
      const offUp = s.onState((st) => {
        if (st !== "up") return;
        void deps.hello(host).then(
          (h) => {
            if (!getApp().hosts.some((x) => x.id === host.id)) return;
            setLive(host.id, { hello: h });
            deps.onHello?.(host, h);
          },
          () => {},
        );
      });
      return () => {
        offWire();
        offUp();
        offHealth();
        offAsks();
        offAway();
      };
    },
  });
  return {
    sync(hosts) {
      fleet.sync(hosts);
      for (const [id, c] of clients)
        if (!hosts.some((h) => h.id === id)) {
          c.failPending("That machine isn't paired any more.");
          clients.delete(id);
        }
    },
    pause: () => fleet.pause(),
    resume: () => fleet.resume(),
    retryNow: (id) => fleet.retryNow(id),
    refresh: (id) => fleet.refresh(id),
    conn: clientOf,
    stopAll: () => fleet.stopAll(),
  };
}

let current: Conns | null = null;

/** boot.ts's, from then on. */
export function useConns(c: Conns) {
  current = c;
}

/** One machine's daemon: requests, terminals, transcripts. */
export function conn(hostId: string): HostClient {
  if (!current) return new HostClient(hostId, () => null);
  return current.conn(hostId);
}

/** Try the machines now (the offline bar's tap): one, or every one. */
export const retryNow = (hostId?: string) => current?.retryNow(hostId);

/** Pull to refresh: a fresh Snapshot from the machine, or its socket now. */
export const refreshHost = (hostId: string) => current?.refresh(hostId) ?? Promise.resolve();

export const ready = (hostId: string) => isOnline(getApp().live[hostId]);

/** Wait until `hostId` is reached with its daemon's world in (its Snapshot),
 *  up to `waitMs`. */
export function whenReady(hostId: string, waitMs = 15_000): Promise<void> {
  const host = getApp().hosts.find((h) => h.id === hostId);
  if (!host) return Promise.reject(new Error("That machine isn't paired any more."));
  if (ready(hostId)) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const check = () => {
      if (!ready(hostId)) {
        if ((getApp().live[hostId] ?? NO_LIVE).socket === "revoked") done(new Error(`${host.name} removed this phone. Pair again.`));
        return;
      }
      done(null);
    };
    const done = (e: Error | null) => {
      clearTimeout(timer);
      off();
      if (e) reject(e);
      else resolve();
    };
    const off = subscribe(check);
    const timer = setTimeout(() => {
      off();
      reject(new Error(`${host.name} didn't answer in time.`));
    }, waitMs);
    check();
  });
}
