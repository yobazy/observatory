// The machines this one switches to, and whether each answers (machines.tsx,
// the status bar's Machines item, Settings › Machines). One watcher for the
// whole window: every place that shows a machine asks for it to be watched,
// it's looked at every 30 s and when the window is looked at again, and a
// Retry looks at once. All of them read the same state. When each machine
// last answered is kept between runs (localStorage), so one that's been
// asleep for days says so from the first look (S135).
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IS_WEB } from "./platform";
import { getState, setState, useAppState } from "../nebula/store";
import { isPreview } from "../nebula/client";
import { savePrefs } from "../nebula/theme";
import { machineList, migrateMachines, type Peer } from "../nebula/machines";
import { finished, probeWeb, readSeen, RECHECK_MS, RECONNECT_MS, started, type Health, type Probe } from "../nebula/machineHealth";

export type Machines = { here: string; peers: Peer[] };

let health: Record<string, Health> = {};
const listeners = new Set<() => void>();
const watched = new Map<string, number>();
const looking = new Set<string>();
let timer: ReturnType<typeof setInterval> | undefined;

function put(url: string, h: Health) {
  health = { ...health, [url]: h };
  listeners.forEach((l) => l());
}

/** The browser preview's made-up machines: pc answers (unless its made-up
 *  connection is lost, `?hub=down`, when it's asleep), studio's server is
 *  off, anything else is asleep. */
function previewLook(url: string): Promise<Probe> {
  const host = url.replace(/^https?:\/\//, "");
  const lost = () => Object.values(getState().hubs).some((h) => h.url === url && h.state === "unreachable");
  const p = (): Probe =>
    host.startsWith("pc.") && !lost()
      ? { state: "connected", name: "pc", version: "0.21.0" }
      : host.startsWith("studio.")
        ? { state: "server_off", detail: "tailscale serve answered (502), but nothing is running behind it" }
        : { state: "asleep", detail: "no answer in 5 seconds" };
  return new Promise((r) => setTimeout(() => r(p()), 600));
}

const SEEN_KEY = "observatory.machinesSeen";

/** When the preview's made-up machines last answered: studio a few hours
 *  ago, anything asleep two days ago. */
function previewSeen(url: string): number | undefined {
  const host = url.replace(/^https?:\/\//, "");
  if (host.startsWith("pc.")) return undefined;
  return Date.now() - (host.startsWith("studio.") ? 3 : 50) * 3600_000;
}

/** When `url` last answered, as kept from earlier runs. */
function seenBefore(url: string): number | undefined {
  if (isPreview()) return previewSeen(url);
  try {
    return readSeen(localStorage.getItem(SEEN_KEY))[url];
  } catch {
    return undefined;
  }
}

function keepSeen(url: string, at: number) {
  if (isPreview()) return;
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify({ ...readSeen(localStorage.getItem(SEEN_KEY)), [url]: at }));
  } catch {
    // Storage full or off: it's known again at the next answer.
  }
}

/** A machine's state before its first look this run: nothing, or when it
 *  last answered in an earlier one. */
function remembered(url: string): Health | undefined {
  const seenAt = seenBefore(url);
  return seenAt ? { state: "checking", busy: false, seenAt } : undefined;
}

/** One look at a machine, without keeping the answer (Settings' Test). */
export function look(url: string): Promise<Probe> {
  if (IS_WEB) return probeWeb(url);
  if (isPreview()) return previewLook(url);
  return invoke<Probe>("machine_check", { url }).catch((e) => ({ state: "asleep", detail: String(e) }) as Probe);
}

/** Look at a machine now. `byHand` is a Retry: it shows checking. */
export async function checkNow(url: string, byHand = false): Promise<void> {
  if (looking.has(url)) return;
  looking.add(url);
  put(url, started(health[url] ?? remembered(url), byHand));
  const p = await look(url);
  looking.delete(url);
  const { health: next, again } = finished(health[url], p, Date.now());
  put(url, next);
  if (next.seenAt && p.state === "connected") keepSeen(url, next.seenAt);
  if (again) setTimeout(() => watched.has(url) && void checkNow(url), RECONNECT_MS);
}

const checkAll = () => watched.forEach((_, url) => void checkNow(url));
const onShow = () => document.visibilityState === "visible" && checkAll();

function watch(urls: string[]): () => void {
  for (const url of urls) {
    const n = watched.get(url) ?? 0;
    watched.set(url, n + 1);
    if (n === 0 && !health[url]?.probe) void checkNow(url);
  }
  if (!timer && watched.size) {
    timer = setInterval(checkAll, RECHECK_MS);
    document.addEventListener("visibilitychange", onShow);
  }
  return () => {
    for (const url of urls) {
      const n = (watched.get(url) ?? 1) - 1;
      if (n > 0) watched.set(url, n);
      else watched.delete(url);
    }
    if (timer && !watched.size) {
      clearInterval(timer);
      timer = undefined;
      document.removeEventListener("visibilitychange", onShow);
    }
  };
}

/** Each watched machine's state, by address. */
export function useHealth(): Record<string, Health> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => health,
  );
}

/** Keep these machines watched while the caller is on screen. */
export function useWatch(peers: Peer[]) {
  const key = peers.map((p) => p.url).join("\n");
  useEffect(() => (key ? watch(key.split("\n")) : undefined), [key]);
}

/** This machine's name and the others. In the Mac app they come from its
 *  prefs (copying the old text pref into the list the first time); a web
 *  page asks its server, whose `--peer` flags name them. */
export function useMachines(): Machines | null {
  const { prefs } = useAppState();
  const [served, setServed] = useState<Machines | null>(null);

  useEffect(() => {
    if (IS_WEB) return;
    const moved = migrateMachines(prefs);
    if (moved) void savePrefs({ ...prefs, ...moved });
  }, [prefs]);

  // The server reads its name from the same prefs, so a rename asks again.
  const name = prefs.machineName;
  useEffect(() => {
    if (!IS_WEB) return;
    let alive = true;
    const load = () =>
      invoke<Machines>("machines").then(
        (m) => alive && setServed(m),
        () => alive && setTimeout(load, 3000),
      );
    void load();
    return () => {
      alive = false;
    };
  }, [name]);

  const list = prefs.machineList;
  const text = prefs.machines;
  return useMemo(
    () => (IS_WEB ? served : { here: name?.trim() || "This Mac", peers: machineList({ machineList: list, machines: text }) }),
    [served, name, list, text],
  );
}

/** Show a machine's threads: its page here on the web; in the Mac app, which
 *  lists every machine's threads (S44), the list filtered to it. `toggle`
 *  (its chip) shows every machine again when it's already filtered to it. */
export function openMachine(p: Peer, toggle = false) {
  if (IS_WEB) location.assign(`${p.url}/`);
  else setState((s) => ({ view: "sessions", machineFilter: toggle && s.machineFilter === p.name ? null : p.name }));
}

/** A machine's own page in a window of its own (S47): the Mac app's menu
 *  item "Open pc's own window", for what its list doesn't show yet. */
export function openMachineWindow(p: Peer) {
  if (!IS_WEB && !isPreview()) void invoke("open_machine", { name: p.name, url: p.url }).catch(() => undefined);
}
