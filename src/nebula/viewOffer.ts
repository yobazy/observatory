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

export type Doing = { on: "changes" } | { on: "preview"; port?: string } | { on: "pr"; number?: number } | { on: "file"; path: string };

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
  /** Why it's the one offered. */
  why: string;
  /** What a click does. */
  act: string;
  path?: string;
  /** The dev server's port, when its steps name one of several. */
  port?: string;
}

// Where a command starts: not a word in the middle of another's arguments.
const START = String.raw`(?:^|[;&|(])\s*(?:\w+=\S*\s+)*`;
/** A command about a pull request, and the one it names: its checks, its review, its merge. */
const PR_COMMAND = new RegExp(String.raw`${START}gh\s+(?:pr\s+(?:create|checks|view|ready|edit|comment|merge)(?:\s+(?:\S*/pull/)?(\d+)\b)?|run\s+(?:watch|view|list)\b)`, "m");
/** A command that starts what a preview shows. */
const SERVE_COMMAND = new RegExp(String.raw`${START}(?:npx\s+)?(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve|preview)|vite(?!\s+(?:build|optimize))|next\s+dev|astro\s+dev)(?=\s|$)`, "m");
/** A tool that drives a browser: it's looking at what it made. */
const BROWSER_TOOL = /^mcp__[^_].*(?:playwright|chrome|browser)/i;

function doingOf(s: TStep, ports: string[]): Doing | null {
  if (EDITS.has(s.tool)) return { on: "changes" };
  if (BROWSER_TOOL.test(s.tool)) return { on: "preview" };
  if (s.tool === "Bash") {
    const pr = PR_COMMAND.exec(s.target);
    if (pr) return pr[1] ? { on: "pr", number: Number(pr[1]) } : { on: "pr" };
    const port = ports.find((p) => new RegExp(`(?:localhost|127\\.0\\.0\\.1):${p}\\b`).test(s.target));
    if (port) return { on: "preview", port };
    if (SERVE_COMMAND.test(s.target)) return { on: "preview" };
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
  const changes = (why: string): Offer => ({ kind: "changes", label: f.files ? `${f.files} changed` : "Changes", why, act: "Show the changes" });
  const preview = (why: string, port?: string): Offer => ({ kind: "preview", label: "Preview", why, act: "Open it", port });
  const pr = (why: string): Offer => ({ kind: "pr", label: `PR #${f.pr}`, why, act: "Show the pull request" });
  const d = f.status === "running" ? f.doing : null;
  if (d?.on === "changes") return changes("It's editing files.");
  if (d?.on === "preview" && f.serving) return preview("It's on its preview.", d.port);
  if (d?.on === "pr" && f.pr !== null && (d.number ?? f.pr) === f.pr) return pr("It's on its pull request.");
  if (d?.on === "file") return { kind: "file", label: base(d.path), why: `It's reading ${base(d.path)}.`, act: "Open the file", path: d.path };
  // What's there, and not who left it: a checkout can be shared. Uncommitted
  // work is newer than its pull request.
  if (f.pr !== null && !f.files) return pr("Its pull request is open.");
  if (f.serving) return preview("Its preview is running.");
  if (f.files || f.ahead) return changes(f.files ? "Its checkout has uncommitted changes." : "Its branch has new commits.");
  return null;
}

/** How long after your last key, click or scroll the offer stays as it was. */
export const STILL_MS = 1500;

/** What the button says now. While it's pointed at or focused it keeps what it
 *  said, so a click opens what you read; while you type, click or scroll it
 *  waits. Another thread's is never kept, nor having had nothing to say. */
export function shownOffer(was: { thread: string; offer: Offer | null } | null, thread: string, next: Offer | null, held: boolean): Offer | null {
  return held && was?.thread === thread && was.offer ? was.offer : next;
}
