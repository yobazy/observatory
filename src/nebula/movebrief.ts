// Moving a thread to another project: a session belongs to its checkout, so
// it can't follow; a new one starts there with this brief instead — what
// was asked, where it got to, what it changed, and where the old one is.
// Kept free of the app so its tests run under plain Node.

import { withoutAdded, withoutAddedLine } from "./addedLines.ts";
import { EDITS, type Entry } from "./transcript.ts";

/** The most asks the brief lists, the latest kept; and how much of the last reply it quotes. */
export const MAX_ASKS = 6;
export const MAX_SAID = 1500;
/** The most of a chat's conversation the brief carries, the latest kept. */
export const MAX_TALK = 16_000;

export interface MoveFrom {
  thread: string;
  project: string;
  branch: string;
  /** The checkout's folder. */
  path: string;
  /** What you asked it, oldest first, when there's no transcript to read. */
  prompts: string[];
  /** Its conversation (transcript.ts), when the app can read one. */
  entries?: Entry[] | null;
  /** Why it's being picked up elsewhere, and the brief's last line: a move
   *  to another project unless said otherwise (a parked thread, park.ts). */
  why?: string;
  close?: string;
  /** It's a chat (chats.ts): what's in it is what was said, so the brief
   *  carries the conversation, not just the asks and the last reply. */
  chat?: boolean;
}

const tilde = (p: string) => p.replace(/^\/Users\/[^/]+/, "~");

function relative(path: string, root: string): string {
  const r = root.replace(/\/+$/, "");
  return r && path.startsWith(`${r}/`) ? path.slice(r.length + 1) : tilde(path);
}

export function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max).trimEnd()}…` : t;
}

/** The files a thread's edits touched, relative to its checkout, each once. */
export function changedFiles(entries: Entry[], root: string): string[] {
  return [...new Set(entries.flatMap((e) => e.steps.filter((s) => EDITS.has(s.tool) && s.target).map((s) => relative(s.target, root))))];
}

const quoted = (text: string) => text.trim().replace(/^/gm, "> ");

/** A chat's messages both ways, the oldest left out past MAX_TALK. */
function talkOf(entries: Entry[]): string | null {
  const said = entries
    .filter((e) => (e.kind === "you" || e.kind === "claude") && e.text.trim())
    .map((e) => (e.kind === "you" ? `Me:\n${quoted(withoutAdded(e.text))}` : `You:\n${quoted(e.text)}`));
  if (!said.some((s) => s.startsWith("You:"))) return null;
  const kept: string[] = [];
  let room = MAX_TALK;
  for (const s of [...said].reverse()) {
    if (kept.length && s.length > room) break;
    kept.unshift(clip(s, MAX_TALK));
    room -= s.length;
  }
  const whole = kept.length === said.length;
  return [whole ? "What we said there:" : `What we said there (the last ${kept.length} of ${said.length} messages):`, ...kept].join("\n\n");
}

/** The new thread's first prompt. */
export function moveBrief(from: MoveFrom): string {
  const entries = from.entries ?? [];
  const asked = entries.length ? entries.filter((e) => e.kind === "you").map((e) => withoutAdded(e.text)) : from.prompts.map(withoutAddedLine);
  const asks = asked.map((a) => a.trim()).filter(Boolean);
  const lastSaid = [...entries].reverse().find((e) => e.kind === "claude" && e.text.trim())?.text ?? null;
  const files = changedFiles(entries, from.path);

  const talk = from.chat ? talkOf(entries) : null;
  if (talk)
    return [
      `This continues “${from.thread}”, a chat that belonged to no project, moved here because it's about this one.`,
      talk,
      "Carry the conversation on from there, now with this project to look at. Don't build or change anything until I ask.",
    ].join("\n\n");

  const parts = [
    `This continues “${from.thread}”, a thread in ${from.project} (branch ${from.branch}, ${tilde(from.path)}), ${from.why ?? "moved here because the work belongs in this project"}. That thread still has the whole conversation.`,
  ];
  if (asks.length) {
    const shown = asks.slice(-MAX_ASKS);
    parts.push(
      [
        asks.length > shown.length ? `What was asked there (the last ${shown.length} of ${asks.length}):` : "What was asked there:",
        ...shown.map((a) => `- ${clip(a, 600).replace(/\n+/g, " ")}`),
      ].join("\n"),
    );
  }
  if (lastSaid) parts.push(`Where it got to, in its last words:\n${clip(lastSaid, MAX_SAID).replace(/^/gm, "> ")}`);
  if (files.length) parts.push(`Files it changed there:\n${files.map((f) => `- ${f}`).join("\n")}`);
  parts.push(from.close ?? "Pick up from there, in this project.");
  return parts.join("\n\n");
}
