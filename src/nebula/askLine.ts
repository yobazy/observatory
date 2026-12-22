// What a prompt in a thread's terminal asks about, in one line for its row in
// Decisions (InboxRail.tsx): the command it would run, or the question that
// names the file. Pure; the screen is read by terminalAsk.ts.
import type { Question } from "./question.ts";

/** "Do you want to proceed?" says nothing on its own. */
const GENERIC = /^(do you want to|would you like to)\s+(proceed|continue|allow this)\b[^/]*\?$/i;
/** The panel's own title over a command: "Bash command", "Fetch". */
const TITLE = /^(\S+ )?command$|^(fetch|web search|tool use)$/i;
/** A form's row of tabs. */
const TABS = /^[☐☒✔]/;

export function askLine(q: Pick<Question, "prompt" | "detail"> | null): string | null {
  if (!q) return null;
  const prompt = q.prompt.trim();
  if (prompt && !GENERIC.test(prompt)) return prompt;
  const rows = (q.detail ?? []).map((l) => l.trim()).filter((l) => l && !TABS.test(l));
  return rows.find((l) => !TITLE.test(l)) ?? (prompt || null);
}
