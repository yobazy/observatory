// A thread on a machine this Mac can't reach (S130): its reply box waits,
// saying why, and a card at the thread's foot says since when, why in plain
// words (from the machine's last look, machineHealth.ts), and offers Check
// again. Both go by themselves when the machine's connection is back.
//
// The pure part, kept free of the app so its tests run under plain Node.
import { clock } from "./limitCard.ts";
import type { HubLink } from "./remote";
import type { Health, MachineState } from "./machineHealth";

export interface Gate {
  /** A reply goes now, rather than queueing for the turn's end. */
  canSend: boolean;
  /** Why nothing can go at all, as the reply box says it; null when it can. */
  blocked: string | null;
}

/** Whether a reply to a thread sends now, queues, or can't go: behind a
 *  queued prompt it waits its turn, and to a machine whose connection isn't
 *  up (remote.ts `offline`) nothing goes. `machine` null is this Mac. */
export function sendGate(p: { idle: boolean; atPrompt: boolean; queued: number; machine: string | null; link: Pick<HubLink, "state"> | undefined }): Gate {
  if (p.machine && p.link?.state !== "connected") return { canSend: false, blocked: `Messages can't be sent until ${p.machine} reconnects.` };
  return { canSend: p.idle || (p.atPrompt && !p.queued), blocked: null };
}

/** "pc is unreachable · since 2:14 PM", with the day when it wasn't today. */
export function offlineTitle(machine: string, since: number | null, now: number): string {
  if (!since) return `${machine} is unreachable`;
  const at = new Date(since);
  const day = at.toDateString() === new Date(now).toDateString() ? "" : `${at.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, `;
  return `${machine} is unreachable · since ${day}${clock(since)}`;
}

/** Whether a lost machine's low memory (`low`, machineLoadWatch.ts) is the
 *  reason to give. This Mac's own network comes first, and so does a last look
 *  that found its server off, also while the next look runs. */
export const blameMemory = (low: boolean, health: Pick<Health, "probe"> | undefined, online: boolean): boolean =>
  low && online && health?.probe?.state !== "server_off";

/** Why, and what to do, in one line: this Mac's own network first, then
 *  what the last look at the machine found. */
export function offlineWhy(state: MachineState | undefined, online: boolean): string {
  if (!online) return "This Mac has no network. It reconnects once it's back.";
  switch (state) {
    case "asleep":
      return "No answer: it may be asleep or off the tailnet. Wake it, or check Tailscale on both.";
    case "server_off":
      return "It answers, but its Observatory server is off. Start it there.";
    case "connected":
      return "Its server answers again. The thread's connection is coming back.";
    default:
      return "The connection dropped. Checking whether it answers…";
  }
}
