// "None of these" on a decision: every option turned down, and what to change
// instead. It's kept as an answer you wrote, so it goes where any answer goes
// (a thread's message, a lead's desk, Resolved) and says in words that
// nothing was approved. With nothing written it's the plain decline. Pure,
// tested in tests/turnDown.test.mjs.
import { DECLINE } from "./replyAnswers.ts";

const SAYS = "None of these, so nothing here is approved. Change this, then ask me again: ";

/** The answer that turns a decision's options down. */
export const turnDown = (change: string): string => (change.trim() ? SAYS + change.replace(/\s*\n\s*/g, " ") : DECLINE);

/** What `answer` asks to change: "" for a plain decline, null when it doesn't turn the options down. */
export const turnedDown = (answer: string): string | null => (answer.trim() === DECLINE ? "" : answer.startsWith(SAYS) ? answer.slice(SAYS.length) : null);

/** The same in a few words, for lists. */
export const turnedDownWords = (change: string): string => (change.trim() ? `None of these: ${change.trim()}` : "None of these");
