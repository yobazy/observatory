import type { Agent } from "./types";
import { changedFiles, clip } from "./movebrief.ts";
import { withoutAdded, withoutAddedLine } from "./addedLines.ts";
import type { Entry } from "./transcript";

const WEEK = 7 * 86400000;

export function priority(a: Pick<Agent, "status" | "unseen" | "status_changed_at">, active: boolean, now: number) {
  if (a.status === "needs_feedback") return 0;
  if (a.status === "running") return 5;
  if (a.status === "disconnected") return 6;
  if (a.unseen) return 1;
  if (active) return 2;
  if (a.status_changed_at && now - a.status_changed_at >= WEEK) return 3;
  return 4;
}

export const actions = ["Answer", "Review", "Continue", "Revisit", "Open", "Running", "Disconnected"];

export function recap(entries: Entry[], prompts: string[], root: string) {
  const asks = entries.filter(e => e.kind === "you").map(e => withoutAdded(e.text).trim()).filter(Boolean);
  if (!asks.length) asks.push(...prompts.map(p => withoutAddedLine(p).trim()).filter(Boolean));
  const replies = entries.filter(e => e.kind === "claude" && e.text.trim());
  const decisions = replies.flatMap(e => e.text.split("\n")).filter(line =>
    /^(?:[-* ]*)?(?:decision\b|we (?:decided|chose|agreed)\b)/i.test(line));
  const files = changedFiles(entries, root);
  return [
    ["Goal", asks[0]],
    ["Latest request", asks.length > 1 ? asks.at(-1) : ""],
    ["Decision", decisions.at(-1)],
    ["Last reply", replies.at(-1)?.text],
    ["Changed", files.slice(0, 5).join(", ") + (files.length > 5 ? " and " + (files.length - 5) + " more" : "")],
  ].flatMap(([label, value]) => value && label ? [[label, clip(value, 440)]] : []);
}

export function repeats(words: string[]) {
  const keys = words.map(w => w.trim().toLowerCase().replace(/\s+/g, " "));
  return keys.length - new Set(keys).size;
}
