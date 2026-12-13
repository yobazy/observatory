// Each project's own logo as its machine finds it (S75: `project_logo_small`,
// the desktop's finder server-side, bitmaps the phone can draw, cached
// there too), asked once per machine and folder while the app runs. A
// server from before S75 doesn't know the command: no logo then.
import { useSyncExternalStore } from "react";
import { conn } from "./client";
import { online } from "./store";
import { getApp } from "./store";

const logos = new Map<string, string | null>();
const asking = new Set<string>();
const subs = new Set<() => void>();
let version = 0;

const key = (hostId: string, repo: string) => `${hostId}\n${repo}`;

/** The logo of `repo` on that machine: a data URL, null for none, undefined
 *  while not known. */
export const logoOf = (hostId: string, repo: string) => logos.get(key(hostId, repo));

/** Ask that machine, once, when it's reached. */
export function askLogo(hostId: string, repo: string) {
  const k = key(hostId, repo);
  if (logos.has(k) || asking.has(k) || !online(getApp(), hostId)) return;
  asking.add(k);
  conn(hostId)
    .invoke<string | null>("project_logo_small", { repo })
    .then(
      (url) => logos.set(k, typeof url === "string" && url.startsWith("data:image/") ? url : null),
      (e: unknown) => {
        // An older server: none, for good. Anything else is asked again later.
        if (/unknown command|not available/i.test(String(e instanceof Error ? e.message : e))) logos.set(k, null);
      },
    )
    .finally(() => {
      asking.delete(k);
      version++;
      subs.forEach((f) => f());
    });
}

/** Re-render when a logo comes in. */
export function useLogos(): number {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => version,
  );
}
