// A line begun for a prompt's own answer, by thread, and what it was begun
// for: the panel it's typed on can go and come back (Keys, another screen, a
// read that fails) without losing it. Only while the app runs: it may be a
// password.
import type { TerminalAsk } from "./terminalAsk";

export interface TypedLine {
  text: string;
  /** What was asked as its first letter went in, and whether a choice opened the line. */
  ask: TerminalAsk;
  own: boolean;
}

const lines = new Map<string, TypedLine>();
export const lineOf = (key: string): TypedLine | null => lines.get(key) ?? null;
export function keepLine(key: string, line: TypedLine) {
  if (line.text) lines.set(key, line);
  else lines.delete(key);
}
