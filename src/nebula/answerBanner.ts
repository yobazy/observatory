// The assistant's answer as a banner has it, for when you asked and went back
// to something else.
import { chatPreview } from "./projectChat.ts";
import { replyIn } from "./topTalk.ts";
import type { Transcript } from "./transcript.ts";

/** How long its last words are waited for once its turn shows finished. */
export const SAID_BY_MS = 5000;

/** What it last said to you, in a line; null while its turn isn't over in the
 *  log, when it was answering another thread, or stopped before it answered:
 *  what it said on the way to a step isn't the answer. */
export function answerIn(log: Pick<Transcript, "entries" | "turnEndedAt"> | null): string | null {
  if (!log || log.turnEndedAt === null) return null;
  const last = [...log.entries].reverse().find((e) => e.kind !== "claude" || e.text.trim());
  if (last?.kind !== "claude" || replyIn(log.entries)?.n !== last.n) return null;
  // Its card's heading says nothing without what's under it.
  return chatPreview(last.text.replace(/^[\s*_#]*needs you[\s*_:]*$/im, ""), 180) || null;
}
