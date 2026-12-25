// The close verdict a Codex thread is asked to end its replies on, the one
// Claude Code threads give from their CLAUDE.md: the sidebar, Close thread,
// closing by itself and the clean up of merged worktrees read it
// (verdictLine.ts, autoclean/reply.rs). Codex gives none by itself, so its
// finished threads stayed until you closed them. Pure, so its tests run
// under Node.

import { CHAT_LINE } from "./chatLine.ts";

/** The same words as close_line.rs, which adds them to what the server starts. */
export const CLOSE_LINE =
  'End every reply with a close verdict on a line of its own, last but for a DONE line if you write one: "✅ Safe to close" when the work is over, nothing of yours is still running, uncommitted or left unpushed when there is a remote, and I have nothing to answer or do; "🟠 Keep open: <reason>" when something still runs or waits on me; "🔴 Don\'t close: <reason>" when work is uncommitted or unpushed, even if I asked for that. Check git status, your background commands and your open questions before you say ✅.';

/** `/review main`, and not a path (`/Users/me/shot.png is cut off`). */
const COMMAND = /^\/[\w:-]+(?:\s|$)/;

/** A new thread's first prompt with the line after it, for Codex. Not after
 *  a slash command, which takes the rest as its own words, nor in a chat,
 *  which is told to give none (chatLine.ts). Only a line at the
 *  very end counts as asked: one further up is quoted from another thread. */
export function withCloseLine(prompt: string, kind: string): string {
  const text = prompt.trim();
  if (kind !== "codex" || !text || COMMAND.test(text) || text.endsWith(CLOSE_LINE) || text.endsWith(CHAT_LINE)) return prompt;
  return `${prompt.trimEnd()}\n\n${CLOSE_LINE}`;
}
