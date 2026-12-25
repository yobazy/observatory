// What you say to a lead (S77), through the phone's outbox (S84,
// outbox.ts): at once when it's at rest (woken first when it's asleep);
// held while it works, starts up or waits on a prompt in its terminal, and
// sent when its turn ends, everything held joined into one message, as the
// desktop's chat queues it (enqueue(), queue.ts). The chat shows each
// message from the tap: Sending…, Goes when its turn ends, Sent, Not sent.
import type { Agent } from "@shared/nebula/types";
import { enqueue, type OutItem, type SendOpts } from "./outbox";

export { atRest, noteTurnEnded, heldFor as waitingFor, pump as flush } from "./outbox";

/** Hand `text` to the lead's outbox: "queued" when it's held for the end
 *  of its turn, else "sent" (on its way at once). */
export function sendToLead(hostId: string, agent: Agent, text: string, opts: SendOpts = {}): Promise<"sent" | "queued"> {
  const it = leadDeliver(hostId, agent)(text, opts);
  return Promise.resolve(it.state === "held" ? "queued" : "sent");
}

/** A lead's chat's Deliver: held for the end of its turn when it's busy. */
export const leadDeliver =
  (hostId: string, agent: Pick<Agent, "id" | "status" | "archived" | "status_changed_at">) =>
  (text: string, opts: SendOpts = {}): OutItem =>
    enqueue(hostId, agent, text, { via: "lead", findPlace: true, ...opts, policy: "turn" });
