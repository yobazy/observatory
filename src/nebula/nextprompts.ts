// What you might send next, offered under a thread's latest reply in the
// Read view: your last message and the reply go to the thread's own agent, on
// its small model (suggest.rs), and it answers with a few short prompts. This module builds that prompt and reads the answer; Reader.tsx
// asks once per reply and keeps what came back. Pure, so its tests run under
// Node. Value imports name their .ts files for the same reason.
import { extractJson } from "./router.ts";
import type { Agent, AgentKind } from "./types";

/** Whether a reply is worth suggesting for: you hadn't seen it when you
 *  opened the thread, or the agent worked while you had it open. Opening an
 *  old thread just to read it costs nothing. */
export function freshReply(unseenAtOpen: boolean, workedSinceOpen: boolean): boolean {
  return unseenAtOpen || workedSinceOpen;
}

/** How many suggestions show, and how long one may be. */
export const MAX_PROMPTS = 3;
export const MAX_PROMPT_LENGTH = 140;
/** How much of the reply, and of your message, goes in: their ends, where
 *  the open questions and the ask usually are. */
const MAX_REPLY = 6000;
const MAX_YOURS = 1200;

/** The agents that can be asked with no tools, on a small model of the
 *  thread's login: Claude Code on Haiku, Codex on its Luna, OpenCode on its
 *  `small_model` or a light one, from the thread's provider. The others get no
 *  suggestions: Cursor, Pi, Muse and Grok have no way that's been tried
 *  against a login. */
const SUGGESTS: readonly AgentKind[] = ["claude", "codex", "open_code"];

/** Whether a thread of `kind` gets suggestions. On unless turned off in
 *  Settings, as Orca has them (2026-12-21), though each one is a model call. */
export function suggestsFor(kind: AgentKind, on: boolean | undefined, command: string | undefined): boolean {
  const own = command?.trim();
  if (on === false || own?.toLowerCase() === "off") return false;
  return !!own || SUGGESTS.includes(kind);
}

export interface SuggestAsk {
  /** Whose thread it is, which sends it to the machine the thread is on
   *  (remoteRoute.ts). */
  agent?: string;
  kind?: AgentKind;
  session?: string | null;
  /** Its checkout, whose settings may put it on a provider of its own. */
  folder?: string;
}

/** Who's asked, as `suggest_prompts` takes it (suggest.rs): the thread's own
 *  agent, never another. A command set in Settings is this machine's, so it
 *  runs here and nothing says whose thread it is. */
export function suggestAsk(agent: Pick<Agent, "id" | "kind" | "session_id">, folder: string, command: string | undefined): SuggestAsk {
  return command?.trim() ? {} : { agent: agent.id, kind: agent.kind, session: agent.session_id, folder };
}

const end = (text: string, max: number) => (text.length > max ? `…${text.slice(-max)}` : text);

export function buildSuggestPrompt(you: string, reply: string): string {
  return [
    "You suggest what a developer might type next to a coding agent, after reading its latest reply.",
    "Give up to 3 short prompts, each something they would plausibly send as-is: answer an open",
    "question, take the obvious next step, or ask for something the reply left out. Write them in",
    "the developer's voice, plain and brief (under 15 words), with no numbering or quotes. Skip",
    "anything the reply already did. When there's no sensible next step, give an empty list.",
    "",
    'Answer with JSON only: {"prompts": ["...", "..."]}',
    "",
    "The developer's last message:",
    "<<<",
    end(you.trim(), MAX_YOURS) || "(none)",
    ">>>",
    "",
    "The agent's reply:",
    "<<<",
    end(reply.trim(), MAX_REPLY),
    ">>>",
  ].join("\n");
}

/** The prompts in the CLI's answer: strings only, trimmed, unquoted, no
 *  repeats, at most MAX_PROMPTS. Null when there's no JSON to read. */
export function readSuggestions(text: string): string[] | null {
  const json = extractJson(text);
  if (!json) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const list = Array.isArray(parsed) ? parsed : (parsed as { prompts?: unknown })?.prompts;
  if (!Array.isArray(list)) return null;
  const out: string[] = [];
  for (const p of list) {
    if (typeof p !== "string") continue;
    const s = p
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^(\d+[.)]|[-*•])\s+/, "")
      .replace(/^["“'](.*)["”']$/, "$1")
      .trim();
    if (!s || s.length > MAX_PROMPT_LENGTH) continue;
    if (out.some((o) => o.toLowerCase() === s.toLowerCase())) continue;
    out.push(s);
    if (out.length === MAX_PROMPTS) break;
  }
  return out;
}

/** What the preview's mock CLI answers. */
export function previewSuggestions(): string {
  return JSON.stringify({ prompts: ["Open a PR for it", "Run the sandbox checks first", "What's left to do?"] });
}

/** Orca's way (2026-12-21): the first suggestion shows as the empty reply
 *  box's faint placeholder, where Tab or → takes it, and the chips under the
 *  reply offer the rest. While the box holds a decision's recommended answer,
 *  a pick or a point, all of them stay chips. */
export function nextInBox(next: string[] | null, boxFree: boolean): { ghost: string; chips: string[] | null } {
  if (!next?.length) return { ghost: "", chips: null };
  if (!boxFree) return { ghost: "", chips: next };
  return { ghost: next[0], chips: next.length > 1 ? next.slice(1) : null };
}
