// What the project guard's ask (scope_guard.rs) says on its card: "Read
// baz-vault?" and where that is, in place of the hook's own rows. The heading
// says "Read" only of a command made of nothing but reading; any other is
// asked as going outside the project.
import { ROW_END, shellCalls } from "./shellCalls.ts";

export interface Leave {
  /** "Read baz-vault?" */
  ask: string;
  /** "~/Documents/obsidian/baz-vault is outside Chats." */
  why: string;
}

const HOOK = /^Hook PreToolUse:\S+ requires confirmation/;
const GUARD = /^Hook PreToolUse:\S+ requires confirmation(?: for this command)?: Observatory: (?:Leaving (.+?): )?(.+?) For work outside this thread's project, ask the top lead: nebula ask Lead "<what you need>"\.(?: \[[^\]]*\].*? to update hooks)?/;

/** Programs that only read, whatever they're given but for what WRITES has. */
const READS = new Set(["cd", "cat", "head", "tail", "grep", "egrep", "fgrep", "rg", "ls", "wc", "cut", "tr", "echo", "printf", "pwd", "stat", "du", "diff", "basename", "dirname", "realpath", "true"]);
/** rg runs a program of its own with these. */
const WRITES = /^--(?:pre|hostname-bin)(?:=|$)/;
/** What a call could hide in, or write with, once the words in quotes and the
 *  redirects that only quiet it are out. */
const HIDES = /[`>]|\$\(|<\(|<</;

/** The command with the rows the terminal wrapped put back together, or null
 *  when a row may be a line of its own. A wrapped row keeps the space it broke
 *  at, and its first word wouldn't have fitted on the row before. */
function unwrapped(rows: string[]): string | null {
  const width = Math.max(...rows.map((r) => r.length));
  let out = rows[0] ?? "";
  for (let i = 1; i < rows.length; i++) {
    const first = /^ (\S+)/.exec(rows[i])?.[1];
    if (!first || rows[i - 1].length + 1 + first.length <= width) return null;
    out += rows[i];
  }
  return out;
}

/** Whether all a command does is read. */
export function onlyReads(rows: string[]): boolean {
  const text = unwrapped(rows);
  if (!text) return false;
  // In double quotes a `$(…)` still runs.
  if (/`|\$\(/.test(text.replace(/'[^']*'/g, ""))) return false;
  const bare = text.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, "_").replace(/(?:[12&]?>{1,2}\s*\/dev\/null|2>&1)(?=$|[\s;|&)])/g, " ");
  if (HIDES.test(bare)) return false;
  const calls = shellCalls(text);
  return calls.length > 0 && calls.every((c) => !c.inner.length && READS.has(c.words[0]) && !c.words.some((w) => w.endsWith(ROW_END) || WRITES.test(w)));
}

const tidy = (why: string) => why.replace(/(^|[\s(])\/(?:Users|home)\/[^/\s]+(?=\/)/g, "$1~");
const nameOf = (path: string) => path.replace(/\/+$/, "").split("/").pop()!.trim();
/** A path the command names besides `place`: it goes there too. */
const elsewhere = (command: string, place: string) =>
  [...command.matchAll(/(?:^|[\s"'=:])((?:~|\.\.|\/[\w.])[^\s"';|&]*)/g)].some(([, p]) => {
    const at = tidy(p).replace(/\/+$/, "");
    const up = /^(?:\.\.\/)+(?=[^.])/.exec(at)?.[0].length;
    if (up && place.endsWith(`/${at.slice(up)}`)) return false;
    return at !== "/dev/null" && at !== place && !at.startsWith(`${place}/`);
  });

/** The guard's ask in `foot`, and the rows that aren't it; null when it isn't
 *  the guard asking, or what it says can't be followed. */
export function leaveOf(foot: string[], command: string[]): { leave: Leave; rest: string[] } | null {
  const at = foot.findIndex((l) => HOOK.test(l));
  if (at < 0) return null;
  const text = foot.slice(at).join(" ").replace(/\s+/g, " ");
  const m = GUARD.exec(text);
  if (!m) return null;
  const [all, project, said] = m;
  const why = tidy(said);
  const after = text.slice(all.length).trim();
  // "<path> is outside Chats." or "<path> is in billing, outside shop."
  const path = /^(\/.+?) is (?:in .+?, )?outside /.exec(said)?.[1];
  const name = path ? nameOf(path) : "";
  const reads = !!name && !/\s/.test(name) && onlyReads(command);
  const ask = reads ? `Read ${name}${elsewhere(command.join("\n"), tidy(path!).replace(/\/+$/, "")) ? " and more" : ""}?` : project ? `Go outside ${project}?` : "Go outside its worktree?";
  return { leave: { ask, why }, rest: [...foot.slice(0, at), ...(after ? [after] : [])] };
}
