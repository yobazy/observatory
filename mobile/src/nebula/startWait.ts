// A task sent from Home to a machine that's out of reach: it starts once
// the machine is back, as a reply goes then, and can be taken back till it does.
import { useSyncExternalStore } from "react";
import { getApp, liveOf, online, subscribe } from "./store";

/** Taken back while it waited: not a failure. */
export class TakenBack extends Error {}

const waits = new Map<string, { hostId: string; cancel(): void }>();
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());

const there = (hostId: string) => online(getApp(), hostId) && !!liveOf(getApp(), hostId).world.loaded;

/** Settles once `hostId` is there; task `id` says it's waiting till then. */
export function untilThere(id: string, hostId: string): Promise<void> {
  if (there(hostId)) return Promise.resolve();
  return new Promise((ok, no) => {
    const end = (f: () => void) => {
      off();
      waits.delete(id);
      tell();
      f();
    };
    const off = subscribe(() => {
      if (there(hostId)) end(ok);
      // Removed from the list, it won't be back.
      else if (!getApp().hosts.some((h) => h.id === hostId)) end(() => no(new Error("That machine isn't paired any more.")));
    });
    waits.set(id, { hostId, cancel: () => end(() => no(new TakenBack())) });
    tell();
  });
}

export const cancelWait = (id: string) => waits.get(id)?.cancel();

/** Whether task `id` waits for its machine. */
export const useWaits = (id: string): boolean =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => waits.has(id),
    () => waits.has(id),
  );
