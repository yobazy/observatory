// Keeps what's put away the same on the phone and on each thread's machine
// (decisions_away.rs): what a machine hasn't been told goes first, then its
// list is read, on each fresh world and after each change here; a change made
// there (on the Mac, or by another phone) comes as an event. An older machine
// doesn't have the commands: the phone keeps its own list for it, as before.
// Free of React Native, so the tests drive it with a fake socket.
import type { FleetSocket } from "@shared/hub/fleet";
import type { PutAway } from "./putAway";

export const AWAY_EVENT = "observatory://decisions-away";

type Socket = Pick<FleetSocket, "on" | "invoke">;
const sockets = new Map<string, Socket>();
let book: PutAway | null = null;

const list = (x: unknown): string[] | null => (Array.isArray(x) && x.every((k) => typeof k === "string") ? x : null);

/** Hear a machine's socket (conns.ts wires each one it makes). */
export function wireAway(hostId: string, s: Socket): () => void {
  sockets.set(hostId, s);
  const off = s.on(AWAY_EVENT, (p) => {
    const got = list(p);
    if (got) void book?.heard(hostId, got);
  });
  return () => {
    off();
    if (sockets.get(hostId) === s) sockets.delete(hostId);
  };
}

/** One exchange at a time with each machine. */
const going = new Map<string, Promise<void>>();

export function syncAway(hostId: string): Promise<void> {
  const next = (going.get(hostId) ?? Promise.resolve()).then(() => exchange(hostId)).catch(() => {});
  going.set(hostId, next);
  return next;
}

async function exchange(hostId: string) {
  const s = sockets.get(hostId);
  if (!s || !book) return;
  await book.load();
  const { away, back } = book.unsent(hostId);
  for (const [keys, isBack] of [[away, false], [back, true]] as const) {
    if (!keys.length) continue;
    await s.invoke("decisions_put_away", { keys, back: isBack });
    await book.took(hostId, keys, !isBack);
  }
  const got = list(await s.invoke<unknown>("decisions_away"));
  if (got) await book.heard(hostId, got);
}

/** decisions.ts's list, from then on. */
export function keepAwayIn(b: PutAway) {
  book = b;
  for (const hostId of sockets.keys()) void syncAway(hostId);
}

/** These changed here: their machines are told. */
export function tellAway(keys: readonly string[]) {
  for (const hostId of new Set(keys.map((k) => k.slice(0, k.indexOf("/"))))) void syncAway(hostId);
}
