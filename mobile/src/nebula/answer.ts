// A card's answer as the reader sends it: your picks, what's in the reply
// box, and what you've put in its forms and lists, as one message. The bar
// under the thread (AnswerBar.tsx) and a form's own Send are the same send.
import type { Card } from "@shared/nebula/replycard";
import { isCommand } from "@shared/nebula/steer";
import type { Agent } from "@shared/nebula/types";
import { haptic } from "@/lib/haptics";
import { answering, sendPicks, tapsOf } from "./cardPicks";
import { draftKey, draftOf, setDraft } from "./drafts";
import { dropLater } from "./laterSend";
import { carrying, type Deliver } from "./outbox";
import { alongWith, blocksId, NOTHING } from "./replyBlocks";
import { picksLine, type Skip } from "./replyCards";
import { sent } from "./toast";

/** False when there's nothing of the card's to send. `all`: every form as it
 *  stands, for the form's own button. */
export function sendAnswer(hostId: string, agent: Agent, at: { n: number; card: Card }, deliver: Deliver, opts: { skip?: Skip; went?: string; all?: boolean } = {}): boolean {
  if (agent.archived) return false;
  const key = draftKey(hostId, agent.id);
  const now = tapsOf(key);
  const picked = now?.n === at.n ? now.picks : {};
  const typed = draftOf(key);
  // A form's own button sends the form: a command in the box goes alone, and stays there.
  const text = opts.all && isCommand(typed) ? "" : typed;
  // In a message that didn't go, waiting on Retry or Edit: not in a second one.
  const along = answering(hostId, agent.id, at.n) ? NOTHING : alongWith(blocksId(hostId, agent, at.n), at.card, text, opts.all);
  const said = [picksLine(picked), ...along.names].filter(Boolean).join(" · ");
  if (!said) return false;
  if (text === typed) setDraft(key, "");
  sendPicks(
    hostId,
    agent,
    at,
    picked,
    text,
    carrying(deliver, key),
    opts.skip,
    () => {
      haptic.ok();
      sent(`${opts.went ?? "Sent"} ${said}`);
    },
    along,
  );
  // Its picks held with Undo went with this.
  dropLater(`${key}:${at.n}`);
  haptic.press();
  return true;
}
