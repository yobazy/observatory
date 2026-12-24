// The machines out of reach, after a moment's grace: what the slim bar at
// the top names (OfflineBar), and what a screen with nothing to show yet
// says in place of rows on their way (Reaching).
import { useEffect, useMemo, useState } from "react";
import type { Host } from "@/api/hosts";
import { useApp } from "./store";

const GRACE_MS = 3_000;
/** Reached, and its nebula has said nothing in this long: it isn't answering. */
export const ANSWER_MS = 8_000;
/** Since when each reached machine's nebula has been waited for: kept here, so
 *  opening another screen doesn't start the wait again. */
const askedSince = new Map<string, number>();

/** "pc", "pc and mac", "pc, mac and air". */
export function namesOf(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export interface Away {
  /** The paired machines it looked at. */
  shown: Host[];
  /** No link to these for a while. */
  away: Host[];
  /** Reached, but their nebula doesn't answer. */
  noDaemon: Host[];
  /** These removed this phone. */
  revoked: Host[];
}

/** `only`: the machines a screen is about; else every paired one. */
export function useAway(only?: string[]): Away {
  const hosts = useApp((s) => s.hosts);
  // What it goes by, and nothing else a machine sends.
  const says = useApp((s) => JSON.stringify(s.hosts.map((h) => (s.live[h.id] ? [h.id, { socket: s.live[h.id].socket, downSince: s.live[h.id].downSince, link: s.live[h.id].world.link.state }] : [h.id, null]))));
  const live = useMemo(() => Object.fromEntries(JSON.parse(says) as [string, { socket: string; downSince: number | null; link: string } | null][]), [says]);
  const [, tick] = useState(0);
  const shown = only ? hosts.filter((h) => only.includes(h.id)) : hosts;
  for (const h of hosts) {
    const l = live[h.id];
    if (l?.socket !== "up" || l.link === "connected") askedSince.delete(h.id);
    else if (!askedSince.has(h.id)) askedSince.set(h.id, Date.now());
  }
  const silent = (h: Host) => live[h.id]?.link === "disconnected" || Date.now() - (askedSince.get(h.id) ?? Infinity) >= ANSWER_MS;
  // Looked at again as the next one's time is up.
  const due = Math.min(...shown.flatMap((h) => [(live[h.id]?.downSince ?? Infinity) + GRACE_MS, (askedSince.get(h.id) ?? Infinity) + ANSWER_MS]).filter((at) => at > Date.now()));
  useEffect(() => {
    if (!Number.isFinite(due)) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.max(0, due - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [due]);
  const away = shown.filter((h) => {
    const l = live[h.id];
    return l && l.socket !== "up" && l.socket !== "revoked" && l.downSince !== null && Date.now() - l.downSince >= GRACE_MS;
  });
  const noDaemon = shown.filter((h) => live[h.id]?.socket === "up" && silent(h));
  const revoked = shown.filter((h) => live[h.id]?.socket === "revoked");
  return { shown, away, noDaemon, revoked };
}
