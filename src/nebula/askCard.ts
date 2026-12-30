// A permission prompt as a card says it: "Send message" in Gmail with who
// it's to and what it says, or "Rewrite the header copy" with the script put
// away, in place of the panel as the terminal draws it. Pure: AskDetail.tsx
// draws it, and askSummary.ts words a command that doesn't say what it's for.
import { flagsOf, type Flag } from "./askFlags.ts";
import { leaveOf, type Leave } from "./askLeave.ts";
import type { PanelRow } from "./askPanel.ts";
import type { Question } from "./question.ts";

export interface Field {
  /** As a label: "Send at" for send_at. Null for the rest of one whose name
   *  is off the screen. */
  name: string | null;
  value: string;
}

export interface AskCard {
  /** What it wants to do; null for a command that doesn't say. */
  title: string | null;
  /** The connector it would use: "Gmail". */
  app?: string;
  /** What the connector says the tool does, in its first sentence. */
  about?: string;
  /** What a connector would be given. */
  fields: Field[];
  /** The command, as it is. */
  command: string[];
  flags: Flag[];
  /** What Claude Code adds under the command: why it asks. */
  notes: string[];
  /** The project guard is what asks, and this is its question. */
  leave?: Leave;
  /** Its top is off the screen, so some of it isn't here. */
  cut: boolean;
}

/** The words Claude Code asks every command with. */
const PROCEED = /^do you want to proceed\?$/i;

/** A command this short is as quick to read as words about it. */
export const SHORT = 3;
const ABOUT_MAX = 160;

/** "gmail — Send Message Tool: (MCP)" over a call, or "This tool: gmail —
 *  Send Message" under it, which is all that's left of a tall one. The last
 *  such row is Claude Code's: the ones over it are the connector's words. */
const CALL = /^(.+?) — (.+?) Tool: \(MCP\)$/;
const UNDER = /^This tool: (.+?) — (.+)$/;
const FIELD = /^([\w.$-]+):(?:\s+(.*))?$/;

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const spaced = (s: string) => s.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();

/** "claude.ai Google Calendar" and "plugin:figma:figma" as you'd say them. */
export const appName = (server: string): string => upper(spaced(server.trim().replace(/^claude\.ai\s+/i, "").replace(/^plugin:.*:/, "")));

/** "Send Message" as something it does: "Send message". */
const doing = (tool: string) => upper(spaced(tool).toLowerCase());

/** A value as you'd write it: a list with commas, words without quotes. */
function said(value: string): string {
  const text = value.trim();
  if (!/^["[{]|^(?:true|false|null)$/.test(text)) return value;
  let got: unknown;
  try {
    got = JSON.parse(text);
  } catch {
    return value;
  }
  if (typeof got === "string") return got;
  if (typeof got === "boolean") return got ? "Yes" : "No";
  if (got === null) return "None";
  if (Array.isArray(got) && got.every((v) => typeof v === "string" || typeof v === "number")) return got.join(", ") || "None";
  return value;
}

/** A connector's fields. A value of many rows is behind a bar, so a line of
 *  the message that reads "to: someone" is never taken for a field. */
function fieldsOf(body: PanelRow[]): Field[] {
  const out: { name: string | null; rows: string[] }[] = [];
  for (const row of body) {
    const m = row.bar ? null : FIELD.exec(row.text);
    if (m) out.push({ name: upper(spaced(m[1]).toLowerCase()), rows: m[2] ? [m[2]] : [] });
    else if (out.length) out[out.length - 1].rows.push(row.text);
    else out.push({ name: null, rows: [row.text] });
  }
  return out.map((f) => ({ name: f.name, value: said(f.rows.join("\n")) }));
}

/** The connector's own words for the tool, to the end of a sentence. */
function aboutOf(foot: string[]): string | undefined {
  const from = foot.findIndex((l) => /^About the .+:$/.test(l));
  if (from < 0) return undefined;
  const text = foot.slice(from + 1).filter((l) => !UNDER.test(l)).join(" ");
  const first = /^.+?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;
  return (first.length > ABOUT_MAX ? `${first.slice(0, ABOUT_MAX - 1).trimEnd()}…` : first) || undefined;
}

/** The card for `q`, or null when it's drawn as it is: an edit, whose lines
 *  are what you're asked about, and any prompt not ruled off in parts. */
export function cardOf(q: Pick<Question, "prompt" | "panel">): AskCard | null {
  const p = q.panel;
  if (!p) return null;
  const call = p.head.map((l) => CALL.exec(l)).find(Boolean) ?? UNDER.exec([...p.foot].reverse().find((l) => UNDER.test(l)) ?? "");
  if (call) {
    const about = aboutOf(p.foot);
    return { title: doing(call[2]), app: appName(call[1]), ...(about ? { about } : {}), fields: fieldsOf(p.body), command: [], flags: [], notes: [], cut: !!p.cut };
  }
  const [kind, ...why] = p.head;
  // With its top gone, only the question's own words tell a command from an
  // edit: an edit names its file there.
  if (kind ? !/ command$/i.test(kind) : !PROCEED.test(q.prompt.trim())) return null;
  const command = p.body.map((r) => r.text);
  if (!command.length) return null;
  // A question worded any other way is asked as it is.
  const asks = PROCEED.test(q.prompt.trim()) ? leaveOf(p.foot, p.cut ? [] : command) : null;
  return { title: why.join(" ") || null, fields: [], command, flags: flagsOf(command.join("\n")), notes: asks?.rest ?? p.foot, ...(asks ? { leave: asks.leave } : {}), cut: !!p.cut };
}

/** A connector's card on one line: "Send message with Gmail". */
export const inWords = (card: AskCard): string => (card.app ? `${card.title} with ${card.app}` : (card.title ?? "Run a command"));

/** Whether a model should say what the command does: it doesn't say itself,
 *  and it's too long to see at a glance. */
export const needsWords = (card: AskCard): boolean => !card.title && (card.cut || card.command.length > SHORT);
