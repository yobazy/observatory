// Starting up: read the paired machines from the keychain and connect to
// the last one used. Switching machines goes through here too.
import { AppState } from "react-native";
import { addHost, currentHostId, loadHosts, setCurrentHost, type Host } from "@/api/hosts";
import { DEV_SAME_ORIGIN } from "@/api/api";
import { connectTo, disconnect, retryNow } from "./client";
import { getApp, setApp, subscribe, type AppState as App } from "./store";
import { startPush } from "@/push/push";
import { startUpdates } from "@/lib/updater";
import { startFleet } from "./fleet";

/** DEV ONLY: the web build's stand-in host, the server the page came from. */
const DEV_HOST: Host = { id: "dev-same-origin", name: "this hub (dev)", address: "", token: null, deviceId: null, pairedAt: 0, sameOrigin: true };

let started = false;

export async function boot() {
  if (started) return;
  started = true;
  let hosts = await loadHosts();
  if (DEV_SAME_ORIGIN && !hosts.some((h) => h.sameOrigin)) hosts = await addHost(DEV_HOST);
  const id = await currentHostId();
  const host = hosts.find((h) => h.id === id) ?? hosts[0] ?? null;
  setApp({ booted: true, hosts, host });
  startPush();
  startUpdates();
  if (host) connectTo(host);
  // The other paired machines, quietly, for Projects (S69).
  startFleet();
  // A phone drops the socket while it's locked: back at once when the app is.
  AppState.addEventListener("change", (s) => {
    if (s === "active") retryNow();
  });
}

export async function switchHost(host: Host) {
  await setCurrentHost(host.id);
  connectTo(host);
}

const ready = (s: App, hostId: string) =>
  s.host?.id === hostId && s.socket === "up" && s.world.loaded && s.world.link.state === "connected";

/** Be on `hostId` with its daemon's world in: switch to it if the app is
 *  elsewhere, then wait for its Snapshot (up to `waitMs`). */
export async function ensureOn(hostId: string, waitMs = 15_000): Promise<void> {
  const host = getApp().hosts.find((h) => h.id === hostId);
  if (!host) throw new Error("That machine isn't paired any more.");
  if (ready(getApp(), hostId)) return;
  if (getApp().host?.id !== hostId) await switchHost(host);
  await new Promise<void>((resolve, reject) => {
    const check = () => {
      if (!ready(getApp(), hostId)) return;
      clearTimeout(timer);
      off();
      resolve();
    };
    const off = subscribe(check);
    const timer = setTimeout(() => {
      off();
      reject(new Error(`${host.name} didn't answer in time.`));
    }, waitMs);
    check();
  });
}

/** After the list changed (pair, edit, remove): `prefer` (a machine just
 *  paired), else the current host if it's still there, with its new
 *  address; else the first; else none. */
export function hostsChanged(hosts: Host[], prefer?: string) {
  const was = getApp().host;
  const now = hosts.find((h) => h.id === prefer) ?? hosts.find((h) => h.id === was?.id) ?? hosts[0] ?? null;
  setApp({ hosts });
  if (!now) {
    disconnect();
    setApp({ host: null });
  } else if (!was || now.id !== was.id || now.address !== was.address || now.token !== was.token) void switchHost(now);
  else setApp({ host: now });
}
