// The one view a thread's band offers (S187): its changes while it edits, the
// file it's reading, the preview it's running, or the pull request it waits
// on. Worked out from its log's steps when a card reads them, else from git,
// GitHub and its dev servers. It's only ever offered: a click opens it
// (ViewOffer.tsx). Pure.
import type { AgentStatus } from "./types.ts";
import { EDITS, type Entry, type TStep } from "./transcript.ts";
import { turnStart } from "./subagents.ts";

/** A path's last part. */
const base = (path: string) => path.split("/").pop() || path;

export type Doing = { on: "changes" | "preview" | "pr" } | { on: "file"; path: string };

export interface OfferFacts {
  status: AgentStatus;
  /** What this turn's steps say (doingIn); null when they aren't read, or say nothing. */
  doing: Doing | null;
  /** Files changed in its checkout and not committed. */
  files: number;
  /** The branch has commits of its own. */
  ahead: boolean;
  /** Its branch's pull request, while it's open or a draft. */
  pr: number | null;
  /** It has a dev server that answers. */
  serving: boolean;
}

export type OfferKind = "changes" | "preview" | "pr" | "file";
export interface Offer {
  kind: OfferKind;
  /** The button's words. */
  label: string;
  /** Why it's the one offered, and what a click does. */
  why: string;
  path?: string;
}

/** A command about the branch's pull request: its checks, its review, its merge. */
const PR_COMMAND = /(?:^|[\s;&|(])gh\s+(?:pr\s+(?:create|checks|view|ready|edit|comment|merge)|run\s+(?:watch|view|list))\b/;
/** A command that starts what a preview shows. */
const SERVE_COMMAND = /(?:^|[\s;&|(])(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve|preview)|vite|next\s+dev|astro\s+dev)(?=\s|$)/;
/** A tool that drives a browser: it's looking at what it made. */
const BROWSER_TOOL = /^mcp__[^_].*(?:playwright|chrome|browser)/i;

function doingOf(s: TStep, ports: string[]): Doing | null {
  if (EDITS.has(s.tool)) return { on: "changes" };
  if (BROWSER_TOOL.test(s.tool)) return { on: "preview" };
  if (s.tool === "Bash") {
    if (PR_COMMAND.test(s.target)) return { on: "pr" };
    if (SERVE_COMMAND.test(s.target) || ports.some((p) => new RegExp(`(?:localhost|127\\.0\\.0\\.1):${p}\\b`).test(s.target))) return { on: "preview" };
  }
  return null;
}

/** What the turn under way is on: the last of its steps that says so. Reading
 *  counts only while nothing else has, or a thread that reads between its
 *  edits would be offered something else every few seconds. */
export function doingIn(entries: Entry[], ports: string[]): Doing | null {
  const from = turnStart(entries);
  let file: string | null = null;
  for (let i = entries.length - 1; i >= 0 && entries[i].n > from; i--) {
    const steps = entries[i].kind === "steps" ? entries[i].steps : [];
    for (let k = steps.length - 1; k >= 0; k--) {
      const s = steps[k];
      const doing = s.ok === false ? null : doingOf(s, ports);
      if (doing) return doing;
      if (!file && s.tool === "Read" && s.ok !== false) file = s.target;
    }
  }
  return file ? { on: "file", path: file } : null;
}

/** The view to offer, or null when there's nothing to say. */
export function offerOf(f: OfferFacts): Offer | null {
  const working = f.status === "running";
  const changed = f.files > 0 || f.ahead;
  const changes = (why: string): Offer => ({ kind: "changes", label: f.files ? `${f.files} changed` : "Changes", why: `${why} Show its changes` });
  const preview = (why: string): Offer => ({ kind: "preview", label: "Preview", why: `${why} Open it` });
  const pr = (why: string): Offer => ({ kind: "pr", label: `PR #${f.pr}`, why: `${why} Show the pull request` });
  if (working && f.doing) {
    if (f.doing.on === "changes") return changes("It's editing files.");
    if (f.doing.on === "preview" && f.serving) return preview("It's on its preview.");
    if (f.doing.on === "pr" && f.pr !== null) return pr("It's on its pull request.");
    if (f.doing.on === "file") return { kind: "file", label: base(f.doing.path), why: `It's reading ${base(f.doing.path)}. Open the file`, path: f.doing.path };
  }
  // Uncommitted work is newer than its pull request.
  if (f.pr !== null && !f.files) return pr(working ? "It has a pull request open." : "It's waiting on its pull request.");
  if (f.serving) return preview("Its preview is running.");
  if (changed) return changes(working ? "It has changed files." : "It left changes here.");
  return f.pr !== null ? pr("It has a pull request open.") : null;
}

/** How long after your last key, click or scroll the offer stays as it was. */
export const STILL_MS = 1500;

/** What the button says now. While it's pointed at or focused it keeps what it
 *  said, so a click opens what you read; while you type, click or scroll it
 *  waits. Another thread's is never kept. */
export function shownOffer(was: { thread: string; offer: Offer | null } | null, thread: string, next: Offer | null, held: boolean): Offer | null {
  return was?.thread === thread && held ? was.offer : next;
}
