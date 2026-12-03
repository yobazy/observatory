// The reply box's pickers: `/` at the start lists commands and the
// project's skills, `@` lists the checkout's files. What's open at the
// caret, what matches, and what choosing one puts in the box. Kept free of
// the app so its tests run under plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/composer/pickers/native-chat-slash-command-descriptions.ts,
// src/renderer/src/components/native-chat/composer/pickers/use-native-chat-mention-files.ts

export interface Pick {
  /** What's typed after the `/`, or the path. */
  name: string;
  description?: string;
  /** A project skill rather than one of the CLI's commands. */
  skill?: boolean;
}

/** Claude Code's commands, with Orca's descriptions for them. */
export const SLASH_COMMANDS: Pick[] = [
  { name: "clear", description: "Clear the conversation" },
  { name: "compact", description: "Summarize and compact the conversation" },
  { name: "context", description: "Show context usage" },
  { name: "effort", description: "Choose reasoning effort" },
  { name: "help", description: "Show available commands" },
  { name: "init", description: "Initialize a CLAUDE.md" },
  { name: "mcp", description: "Manage MCP servers" },
  { name: "model", description: "Choose the model" },
  { name: "review", description: "Review the current changes" },
];

export interface Token {
  kind: "slash" | "file";
  /** What's typed after the `/` or `@`. */
  query: string;
  /** Where the token starts (its `/` or `@`) and ends, in the text. */
  from: number;
  to: number;
}

/** The picker the caret is in, if any: `/` and a word at the very start of
 *  the box, or `@` and a path after a space or the start. */
export function tokenAt(text: string, caret: number): Token | null {
  const before = text.slice(0, caret);
  const slash = /^\/([\w:.-]*)$/.exec(before);
  if (slash) return { kind: "slash", query: slash[1], from: 0, to: caret + wordAfter(text, caret) };
  const at = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (at) return { kind: "file", query: at[1], from: caret - at[1].length - 1, to: caret + wordAfter(text, caret) };
  return null;
}

/** How far the word the caret is in goes on past it. */
const wordAfter = (text: string, caret: number) => /^\S*/.exec(text.slice(caret))![0].length;

/** The commands and skills matching `query`: names starting with it first,
 *  then names holding it, then (from three letters on) descriptions holding
 *  it. */
export function filterPicks(picks: Pick[], query: string): Pick[] {
  const q = query.toLowerCase();
  if (!q) return picks;
  const rank = (p: Pick) => {
    const name = p.name.toLowerCase();
    if (name.startsWith(q)) return 0;
    if (name.includes(q)) return 1;
    // A letter or two is in most descriptions: say what you mean first.
    if (q.length >= 3 && p.description?.toLowerCase().includes(q)) return 2;
    return -1;
  };
  return picks
    .map((p, i) => ({ p, i, r: rank(p) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.p);
}

/** `q`'s letters found in order in `s`, scored: letters in a row and at
 *  the start of a word count for more. -1 when they aren't all there. */
function inOrder(s: string, q: string): number {
  let score = 0;
  let at = -1;
  let run = 0;
  for (const c of q) {
    const next = s.indexOf(c, at + 1);
    if (next < 0) return -1;
    run = next === at + 1 ? run + 1 : 0;
    score += 1 + run * 2;
    if (next === 0 || "/._- ".includes(s[next - 1])) score += 3;
    at = next;
  }
  return score;
}

/** How well `path` matches `query`, higher better, or -1 when it doesn't:
 *  the file's name holding it (starting with it best), then the path
 *  holding it, then its letters in order in the name, then in the path. A
 *  shorter name or path wins a tie. */
export function fuzzyScore(path: string, query: string): number {
  const p = path.toLowerCase();
  const q = query.toLowerCase();
  if (!q) return 0;
  const base = p.slice(p.lastIndexOf("/") + 1);
  if (base.includes(q)) return 300 + (base.startsWith(q) ? 50 : 0) - base.length;
  if (p.includes(q)) return 200 - p.length / 10;
  const inBase = inOrder(base, q);
  if (inBase >= 0) return 100 + inBase - base.length / 10;
  const inPath = inOrder(p, q);
  return inPath < 0 ? -1 : inPath - p.length / 100;
}

/** The files matching `query`, best first, at most `limit`. With nothing
 *  typed, the ones nearest the top of the checkout. */
export function filterFiles(files: string[], query: string, limit = 20): string[] {
  if (!query) {
    const depth = (f: string) => f.split("/").length;
    return [...files].sort((a, b) => depth(a) - depth(b) || a.localeCompare(b)).slice(0, limit);
  }
  return files
    .map((f) => ({ f, s: fuzzyScore(f, query) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || a.f.localeCompare(b.f))
    .slice(0, limit)
    .map((x) => x.f);
}

/** The box with `token` replaced by what was chosen, and where the caret
 *  goes after it: "/compact " for a command, "@src/a.ts " for a file. */
export function choose(text: string, token: Token, value: string): { text: string; caret: number } {
  const said = `${token.kind === "slash" ? "/" : "@"}${value} `;
  const rest = text.slice(token.to).replace(/^ /, "");
  return { text: text.slice(0, token.from) + said + rest, caret: token.from + said.length };
}
