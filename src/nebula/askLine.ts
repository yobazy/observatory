// What a prompt in a thread's terminal asks about, in one line for its row in
// Decisions (InboxRail.tsx): the command it would run, or the question that
// names the file. Pure; the screen is read by terminalAsk.ts.
import type { Question } from "./question.ts";
import { cardOf, inWords } from "./askCard.ts";
import { aboutOf, CUT } from "./tallPrompt.ts";

/** "Do you want to proceed?" says nothing on its own. */
const GENERIC = /^(do you want to|would you like to)\s+(proceed|continue|allow this)\b[^/]*\?$/i;
/** A form's row of tabs. */
const TABS = /^[☐☒✔]/;

export function askLine(q: Pick<Question, "prompt" | "detail" | "panel"> | null): string | null {
  if (!q) return null;
  const prompt = q.prompt.trim();
  if (prompt && !GENERIC.test(prompt)) return prompt;
  const card = cardOf(q);
  if (card?.app) return inWords(card);
  const { about, body } = aboutOf(q.detail ?? []);
  // What's left of a long one starts mid-script, which names nothing.
  if (about === CUT) return "A long command in its terminal";
  return body.map((l) => l.trim()).find((l) => l && !TABS.test(l)) ?? (prompt || null);
}
