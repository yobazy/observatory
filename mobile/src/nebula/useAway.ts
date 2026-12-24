// The machines out of reach, after a moment's grace: what the slim bar at
// the top names (OfflineBar), and what a screen with nothing to show yet
// says in place of rows on their way (Reaching).
import { useEffect, useMemo, useState } from "react";
import type { Host } from "@/api/hosts";
import { useApp } from "./store";

const GRACE_MS = 3_000;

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
  const firstDown = Math.min(...shown.map((h) => live[h.id]?.downSince ?? Infinity));
  useEffect(() => {
    if (!Number.isFinite(firstDown)) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.max(0, firstDown + GRACE_MS - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [firstDown]);
  const away = shown.filter((h) => {
    const l = live[h.id];
    return l && l.socket !== "up" && l.socket !== "revoked" && l.downSince !== null && Date.now() - l.downSince >= GRACE_MS;
  });
  const noDaemon = shown.filter((h) => live[h.id]?.socket === "up" && live[h.id]?.link === "disconnected");
  const revoked = shown.filter((h) => live[h.id]?.socket === "revoked");
  return { shown, away, noDaemon, revoked };
}
