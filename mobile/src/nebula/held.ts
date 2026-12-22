// Messages held on their machine (serve/held.rs) while their photos and
// videos go up: handed over at the tap, so the phone may be locked or the app
// put away. iOS finishes the uploads and the machine types the message in.
// outbox.ts decides which go this way and shows how they stand.
import { conn } from "./conns";
import { errText } from "./hostClient";

/** How one stands on its machine. "typing": its keys are going in. */
export interface HeldView {
  id: string;
  state: "waiting" | "typing" | "sent" | "failed" | "cancelled";
  /** Its words, with the paths of the files that are there. */
  text: string;
  error: string | null;
  /** How many of its files haven't come. */
  missing: number;
}

export interface HeldAsk {
  /** The phone's id for it: handed over twice, it's one message. */
  id: string;
  agent: string;
  text: string;
  /** Its files, by the ids they go up under. */
  files: string[];
  /** For the end of the thread's turn (a lead's chat). */
  turn: boolean;
}

export const hold = (hostId: string, message: HeldAsk) => conn(hostId).invoke<HeldView>("hold_message", { message });
export const heldNow = (hostId: string, ids: string[]) => conn(hostId).invoke<HeldView[]>("held_messages", { ids });
export const takeBackHeld = (hostId: string, id: string) => conn(hostId).invoke<HeldView>("cancel_held_message", { id });

/** Machines asked whether they hold messages, and what they said. An older
 *  Observatory doesn't: there the phone waits for the uploads itself. */
const holds = new Map<string, boolean>();

/** What's known of `hostId`: undefined until it's asked. */
export const holdsMessages = (hostId: string) => holds.get(hostId);

/** Ask it, once. Null when it didn't answer. */
export async function askHolds(hostId: string): Promise<boolean | null> {
  const known = holds.get(hostId);
  if (known) return true;
  try {
    await heldNow(hostId, []);
    holds.set(hostId, true);
    return true;
  } catch (e) {
    if (!/not available/.test(errText(e))) return null;
    holds.set(hostId, false);
    return false;
  }
}

/** Forget what they said (the tests). */
export const forgetHolds = () => holds.clear();
