// Telling the assistant's serve what you send it (S175), so that it opens
// things on this phone only in a turn your own words began; with what the
// mover (appMove.ts) goes by. Free of React Native: the outbox uses it.
import { APP_NOTE, newDevice, type StateIn, type Wrote } from "@shared/nebula/appDrive";
import type { World } from "@shared/nebula/intent";
import type { PlaceMachine } from "./appPlaces";
import { conn } from "./conns";

export const HERE = { device: newDevice(), name: "the iPhone app" };
/** Typing to the assistant waits this long at most for its serve to hear so. */
const TELL_MS = 1_500;

/** What there is to go to and say, kept by AppMover (components/AppMover.tsx). */
export interface MoverNow {
  /** The assistant's thread. */
  at: { hostId: string; agentId: string } | null;
  path: string;
  world: World;
  machines: readonly PlaceMachine[];
  waiting: StateIn["waiting"];
}
let now: MoverNow | null = null;
export const keepMover = (m: MoverNow | null) => void (now = m);
export const mover = () => now;

let touchedAt = 0;
let wrote: Wrote | null = null;
/** The last message of yours typed to the assistant, and your last touch. */
export const lastWrote = () => wrote;
export const lastTouch = () => touchedAt;
/** You touched the screen, or typed. */
export const noteTouch = () => void (touchedAt = Date.now());

export const tellServe = (hostId: string, note: Record<string, unknown>): Promise<void> =>
  conn(hostId)
    .invoke(APP_NOTE, { note })
    .then(
      () => undefined,
      () => undefined,
    );
export const sayHere = (hostId: string) => void tellServe(hostId, { here: HERE });

/** Take back act `id`: false when its serve had already sent it on. */
export const undoAct = (hostId: string, id: number): Promise<boolean> =>
  conn(hostId)
    .invoke(APP_NOTE, { note: { undo: { id } } })
    .then((ok) => ok === true, () => false);

/** `text`, which you sent at `at`, is about to be typed into a thread: when
 *  that's the assistant its serve hears so first, which is what lets it open
 *  anything for you. Null for any other. */
export function tellSaid(hostId: string, agentId: string, text: string, at: number): Promise<void> | null {
  if (now?.at?.hostId !== hostId || now.at.agentId !== agentId) return null;
  wrote = { at, screen: now.path };
  return Promise.race([tellServe(hostId, { said: { ...HERE, text } }), new Promise<void>((r) => setTimeout(r, TELL_MS))]);
}
