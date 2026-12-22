// What a thread's row and its hover card say in words: the row's second line
// after the agent, and a worktree's path written from home. Kept free of the
// app so its tests run under plain Node.
import { withoutAddedLine } from "./addedLines.ts";
import type { AgentStatus, PromptEntry } from "./types.ts";

/** The second line's text after the agent: while it works or waits, the line
 *  its CLI gave about what it's doing; a lead-started task's DONE report;
 *  your latest prompt; else the branch it's on. */
export function rowDetail(
  a: { status: AgentStatus; recent_prompts: PromptEntry[] },
  live: string | null,
  report: string | null,
  branch: string | undefined,
): string {
  const working = a.status === "running" || a.status === "needs_feedback";
  const prompt = a.recent_prompts.length ? plainPrompt(a.recent_prompts[a.recent_prompts.length - 1].text) : null;
  return (working && live) || report || prompt || branch || "";
}

/** A prompt as one line of words: without the tags Claude Code wraps pasted
 *  text in, which would take the whole row, or the lines the app added. */
const plainPrompt = (text: string) => withoutAddedLine(text.replace(/<\/?pasted_content\b[^>]*>/g, " ").replace(/\s+/g, " ").trim());

/** A path under a home folder (macOS's /Users/name, Linux's /home/name) as
 *  ~/…, so the card spends its width on the part that differs. */
export function homeShort(path: string): string {
  const m = /^\/(?:Users|home)\/[^/]+(?=\/|$)/.exec(path);
  return m ? `~${path.slice(m[0].length)}` : path;
}

/** Prompt times come in seconds from some nebula versions, ms from others. */
const ms = (t: number) => (t < 1e12 ? t * 1000 : t);

/** When a thread started, as near as the app knows: its oldest prompt kept. */
export function startedAt(prompts: PromptEntry[]): number | null {
  if (!prompts.length) return null;
  return Math.min(...prompts.map((p) => ms(p.submitted_at)));
}
