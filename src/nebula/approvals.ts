// A permission prompt answered from the Read view: declined with your own
// words ("No, and tell Claude what to do differently", then what to do), and
// remembered as one quiet line in the thread ("You allowed Bash: npm test").
// The prompts are the ones read off the terminal (question.ts): Claude
// Code's and Codex's numbered ones, an MCP server's Accept / Decline row, and
// a plan's "No, keep planning". A question the agent put to you (with "Chat
// about this", or boxes to tick) isn't one. Pure but for localStorage, so
// its tests run under Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/prompts/use-native-chat-approval-decline-words.ts,
// src/renderer/src/components/native-chat/prompts/NativeChatApprovalActions.tsx,
// src/renderer/src/components/native-chat/prompts/NativeChatApprovalRecord.tsx

import { cardOf, inWords } from "./askCard.ts";
import type { Choice, Question } from "./question.ts";

const NO = /^no\b/i;
const DECLINE = /^(?:decline|deny|reject)\b/i;
const YES = /^(?:yes|allow|accept|approve|always allow)\b/i;
const FOR_SESSION = /don'?t ask again|for this session|always/i;

/** Whether `q` is a question the agent asked you, not a permission prompt. */
export function askedYou(q: Question): boolean {
  return q.choices.some((c) => c.typed || c.checked !== undefined) || /^chat about this$/i.test(q.choices[q.choices.length - 1]?.label ?? "");
}

/** The choice that turns a permission prompt down, so your own words can
 *  follow it; `plan` when it's a plan's "No, keep planning". */
export function declineOf(q: Question | null): { choice: Choice; plan: boolean } | null {
  if (!q || askedYou(q)) return null;
  const choice = q.choices.find((c) => NO.test(c.label)) ?? q.choices.find((c) => DECLINE.test(c.label));
  return choice ? { choice, plan: /keep planning/i.test(choice.label) } : null;
}

/** The words field's placeholder and the button that sends them. */
export function declineCopy(plan: boolean, who: string): { placeholder: string; button: string } {
  return plan
    ? { placeholder: `Or tell ${who} what to change…`, button: "Send and keep planning" }
    : { placeholder: `Or tell ${who} what to do instead…`, button: "Deny and send" };
}

export interface Answered {
  /** The thread's last entry when it was answered: the line goes after it. */
  after: number;
  at: number;
  verdict: "allowed" | "denied" | "answered";
  /** For the rest of the session ("Yes, and don't ask again"). */
  session?: true;
  /** What it was about: "Bash", "Edit sync.ts", `MCP server "db"`. */
  tool: string;
  /** The command, when the prompt showed one. */
  detail?: string;
  /** The choice, for an answer that's neither yes nor no. */
  choice?: string;
  /** What you told it instead, declining. */
  words?: string;
}

/** What a prompt was asking about, from its panel or its question. */
export function toolOf(q: Question): { tool: string; detail?: string } {
  const edit = /make this edit to (.+?)\?$/i.exec(q.prompt);
  if (edit) return { tool: `Edit ${edit[1]}` };
  const make = /(?:want to )?create (.+?)\?$/i.exec(q.prompt);
  if (make) return { tool: `Write ${make[1]}` };
  const card = cardOf(q);
  if (card?.app) return { tool: inWords(card) };
  const [head, ...rest] = (q.detail ?? []).map((l) => l.trim());
  const detail = rest.find((l) => l) ?? undefined;
  const mcp = head && /^MCP server [“"](.+?)[”"]/.exec(head);
  if (mcp) return { tool: `MCP server “${mcp[1]}”` };
  // A panel's header names the tool ("Bash command", "Edit file", "Fetch"):
  // a few words, letters only. Anything else above the prompt isn't one.
  if (head && /^[A-Za-z][A-Za-z ]{1,38}$/.test(head)) {
    const tool = head.replace(/\s+command$/i, "");
    return detail ? { tool, detail } : { tool };
  }
  const said = q.prompt.trim();
  return { tool: said.length > 80 ? `${said.slice(0, 79).trimEnd()}…` : said || "a request" };
}

/** The record of picking `choice` on `q`, after entry `after`. */
export function answeredOf(q: Question, choice: Choice, after: number, at: number, words?: string): Answered {
  const { tool, detail } = toolOf(q);
  const label = choice.label.replace(/\s*\(esc\)$/i, "");
  const out: Answered = { after, at, tool, verdict: "answered" };
  if (detail) out.detail = detail;
  if (YES.test(label)) {
    out.verdict = "allowed";
    if (FOR_SESSION.test(label)) out.session = true;
  } else if (NO.test(label) || DECLINE.test(label)) out.verdict = "denied";
  else out.choice = label;
  if (words?.trim()) out.words = words.trim();
  return out;
}

/** The line it shows as, without its tool: "You allowed", "You denied". */
export function answeredLine(a: Answered): { mark: "✓" | "✕" | "•"; lead: string; tail: string } {
  if (a.verdict === "allowed") return { mark: "✓", lead: "You allowed", tail: a.session ? " for this session" : "" };
  if (a.verdict === "denied") return { mark: "✕", lead: "You denied", tail: "" };
  return { mark: "•", lead: "You answered", tail: a.choice ? `: ${a.choice}` : "" };
}

/** What the line says it was about. A prompt with no tool to name is kept as
 *  its question: "Do you want to proceed?" is a command's, and any other is
 *  quoted, so the line reads as one sentence. */
export function answeredAbout(a: Answered): string {
  if (/^(?:do you want|would you like) to proceed\?$/i.test(a.tool)) return a.verdict === "answered" ? "a prompt" : "it to proceed";
  return a.tool.endsWith("?") ? `“${a.tool}”` : a.tool;
}

const KEY = "observatory.answered";
/** Kept per thread: the newest this many. */
const KEEP = 60;

const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

function stored(): Record<string, Answered[]> {
  try {
    const got: unknown = JSON.parse(storage()?.getItem(KEY) ?? "{}");
    return got && typeof got === "object" && !Array.isArray(got) ? (got as Record<string, Answered[]>) : {};
  } catch {
    return {};
  }
}

const listeners = new Set<(thread: string) => void>();

/** The prompts answered from the Read view in `thread`, oldest first. */
export function answeredIn(thread: string): Answered[] {
  const got = stored()[thread];
  return Array.isArray(got) ? got : [];
}

/** Remember an answer in `thread`. */
export function noteAnswered(thread: string, a: Answered) {
  const all = stored();
  all[thread] = [...(all[thread] ?? []), a].slice(-KEEP);
  try {
    storage()?.setItem(KEY, JSON.stringify(all));
  } catch {
    // Storage full or refused: the line just won't be there next time.
  }
  listeners.forEach((l) => l(thread));
}

export function onAnswered(fn: (thread: string) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
