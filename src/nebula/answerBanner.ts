// The assistant's answer as a banner has it, for when you asked and went back
// to something else.
import { chatPreview } from "./projectChat.ts";
import type { Transcript } from "./transcript.ts";

/** How long its last words are waited for once its turn shows finished. */
export const SAID_BY_MS = 5000;

/** What it last said to you, in a line; null while its turn isn't over in the
 *  log, or it said nothing after your words. */
export function answerIn(log: Pick<Transcript, "entries" | "turnEndedAt"> | null): string | null {
  if (!log || log.turnEndedAt === null) return null;
  const last = [...log.entries].reverse().find((e) => e.kind === "you" || (e.kind === "claude" && e.text.trim()));
  return last?.kind === "claude" ? chatPreview(last.text, 180) || null : null;
}
