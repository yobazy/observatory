// The close verdict a Codex thread is asked to end its replies on, the one
// Claude Code threads give from their CLAUDE.md: the sidebar, Close thread,
// closing by itself and the clean up of merged worktrees read it
// (verdictLine.ts, autoclean/reply.rs). Codex gives none by itself, so its
// finished threads stayed until you closed them. Pure, so its tests run
// under Node.

/** The same words as close_line.rs, which adds them to what the server starts. */
export const CLOSE_LINE =
  'End every reply with a close verdict on a line of its own, last but for a DONE line if you write one: "✅ Safe to close" when the work is over, nothing of yours is still running, uncommitted or left unpushed when there is a remote, and I have nothing to answer or do; "🟠 Keep open: <reason>" when something still runs or waits on me; "🔴 Don\'t close: <reason>" when work is uncommitted or unpushed, even if I asked for that. Check git status, your background commands and your open questions before you say ✅.';

/** A new thread's first prompt with the line after it, for Codex. Not after
 *  a slash command, which takes the rest as its own words. */
export function withCloseLine(prompt: string, kind: string): string {
  const text = prompt.trim();
  if (kind !== "codex" || !text || text.startsWith("/") || text.includes(CLOSE_LINE)) return prompt;
  return `${prompt.trimEnd()}\n\n${CLOSE_LINE}`;
}
