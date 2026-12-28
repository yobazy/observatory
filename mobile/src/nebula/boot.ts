// Starting up: read the paired machines from the keychain and connect to
// every one of them (S75), closing the sockets in the background and
// opening them again in front. Pairing, editing and removing a machine go
// through hostsChanged.
import { AppState } from "react-native";
import { addHost, currentHostId, loadHosts, setCurrentHost, updateHost, type Host } from "@/api/hosts";
import { DEV_SAME_ORIGIN, authHeaders, hello, socketFor } from "@/api/api";
import { HubSocket } from "@/api/socket";
import { finishing, givesTime } from "@/lib/nativePhone";
import { back, putAway } from "./beforeAway";
import "./outboxAway";
import { router } from "expo-router";
import { sayWent } from "./answersAway";
import { threadHref } from "./routes";
import { openWs } from "./client";
import { createConns, useConns } from "./conns";
import { getApp, setApp } from "./store";
import { startPush } from "@/push/push";
import { startUpdates } from "@/lib/updater";
import { startFleet } from "./fleet";
import { watchGiven } from "./given";
import { askedOf, onReplies } from "./decisions";
import { startKeeping } from "./keep";
import { startMetrics } from "@/metrics/phone";

/** DEV ONLY: the web build's stand-in host, the server the page came from. */
const DEV_HOST: Host = { id: "dev-same-origin", name: "this hub (dev)", address: "", token: null, deviceId: null, pairedAt: 0, sameOrigin: true };

let started = false;

const conns = createConns({
  make: (h) => new HubSocket(socketFor(h), authHeaders(h), openWs),
  hello,
  onHello: (host, h) => {
    // The dev-only host has no name of its own: the server's. Every host
    // learns the machine's name its notifications carry.
    if (host.sameOrigin && host.name !== h.name) void updateHost(host.id, { name: h.name, machine: h.name }).then(hostsChanged);
    else if (host.machine !== h.name) void updateHost(host.id, { machine: h.name }).then(hostsChanged);
  },
});
useConns(conns);

export async function boot() {
  if (started) return;
  started = true;
  // First, so its going to the background sends before the sockets close.
  startMetrics();
  let hosts = await loadHosts();
  if (DEV_SAME_ORIGIN && !hosts.some((h) => h.sameOrigin)) hosts = await addHost(DEV_HOST);
  // The machine the app was on before S75 is the last used one now.
  const last = await currentHostId();
  setApp({ booted: true, hosts, lastHost: hosts.some((h) => h.id === last) ? last : null });
  // Before anything can be sent: what was typed and unsent last time.
  await startKeeping(hosts.map((h) => h.id));
  conns.sync(hosts);
  startPush();
  startUpdates();
  // Where each machine's projects came from, for grouping (S69).
  startFleet();
  watchGiven({ ask: (hostId, cmd, args) => conns.conn(hostId).invoke<unknown>(cmd, args), asks: askedOf, onReplies });
  // No sockets held open for a phone in a pocket: they close in the
  // background, once what was being started has (beforeAway.ts), and come
  // back with the app, at once ("inactive", the app
  // switcher passing over it, isn't background).
  AppState.addEventListener("change", (s) => {
    if (s === "background") putAway(() => conns.pause(), givesTime ? finishing : null);
    else if (s === "active") {
      back();
      conns.resume();
      conns.retryNow();
      sayWent((h, a) => () => router.push(threadHref(h, a)));
    }
  });
}

/** After the list changed (pair, edit, remove): every machine on it gets a
 *  connection, a removed one loses its own, a new address or token a new one. */
export function hostsChanged(hosts: Host[]) {
  setApp((a) => ({ hosts, lastHost: hosts.some((h) => h.id === a.lastHost) ? a.lastHost : null }));
  conns.sync(hosts);
}

/** Remember the machine something was started on: the default next time. */
export function usedHost(hostId: string) {
  if (getApp().lastHost === hostId) return;
  setApp({ lastHost: hostId });
  void setCurrentHost(hostId);
}
