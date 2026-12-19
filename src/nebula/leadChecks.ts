// A lead's permission checks (S156, permission_lead.rs) as they sit in its
// transcript: Observatory's hook asks about one command, and the lead replies
// with one VERDICT line. Neither is said to you, so the chat, the desk and the
// lead's badge show them as what it did, never as a question. Kept free of the
// app so its tests run under plain Node.

const CHECK = /^\s*(?:<pasted_content[^>]*>\s*)?\[question from session "external nebula CLI"\]\s+Permission check [0-9a-f]+ from Observatory\./;
const VERDICT = /^[*`]*VERDICT [0-9a-f]+ (ALLOW|DENY|ASK):[*`]*\s*(.*?)[*`]*$/;

/** The command a check asks about, when `text` is one: its JSON line's. */
export function checkedCommand(text: string): string | null {
  if (!CHECK.test(text)) return null;
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const { command } = JSON.parse(line) as { command?: unknown };
      if (typeof command === "string") return command.replace(/\s+/g, " ").trim();
    } catch {
      // Cut short in the transcript: the check without its command.
    }
  }
  return "";
}

/** A reply that only answers a check, in words; null for any other. */
export function verdictWords(text: string): string | null {
  const m = VERDICT.exec(text.trim());
  if (!m) return null;
  const did = m[1] === "ALLOW" ? "Allowed it" : m[1] === "DENY" ? "Refused it" : "Left it to you";
  return m[2] ? `${did}: ${m[2]}` : did;
}

export const isVerdict = (text: string): boolean => verdictWords(text) !== null;
