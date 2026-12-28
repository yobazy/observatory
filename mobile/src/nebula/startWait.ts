// A task sent from Home to a machine that's out of reach: it starts once
// the machine is back, as a reply goes then, and can be taken back till it does.
import { getApp, liveOf, online, subscribe } from "./store";

/** Taken back while it waited: not a failure. */
export class TakenBack extends Error {}

const waits = new Map<string, () => void>();

export const there = (hostId: string) => online(getApp(), hostId) && !!liveOf(getApp(), hostId).world.loaded;

/** Why it won't be back however long you wait, if it won't. */
function never(hostId: string): string | null {
  const app = getApp();
  const host = app.hosts.find((h) => h.id === hostId);
  // Before the list is read there's none to look in.
  if (!host) return app.booted ? "That machine isn't paired any more." : null;
  return app.live[hostId]?.socket === "revoked" ? `${host.name} removed this phone. Pair again.` : null;
}

/** Settles once `hostId` is there, or can't be again. */
export function untilThere(id: string, hostId: string): Promise<void> {
  if (there(hostId)) return Promise.resolve();
  return new Promise((ok, no) => {
    const end = (e?: Error) => {
      off();
      waits.delete(id);
      if (e) no(e);
      else ok();
    };
    const look = () => {
      const why = never(hostId);
      if (there(hostId)) end();
      else if (why) end(new Error(why));
    };
    const off = subscribe(look);
    waits.set(id, () => end(new TakenBack()));
    look();
  });
}

/** Stop waiting: false when it had started by then. */
export function cancelWait(id: string): boolean {
  const cancel = waits.get(id);
  cancel?.();
  return !!cancel;
}
