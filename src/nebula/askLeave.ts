// What the project guard's ask (scope_guard.rs) says on its card: "Read
// big-vault?" and where that is, in place of the hook's own rows. The heading
// says "Read" only of a command made of nothing but reading; any other is
// asked as going outside the project.

export interface Leave {
  /** "Read big-vault?" */
  ask: string;
  /** "~/Documents/obsidian/big-vault is outside Chats." */
  why: string;
}

const HOOK = /^Hook PreToolUse:\S+ requires confirmation/;
const GUARD = /^Hook PreToolUse:\S+ requires confirmation(?: for this command)?: Observatory: (?:Leaving (.+?): )?(.+?) For work outside this thread's project, ask the top lead: nebula ask Lead "<what you need>"\.(?: \[[^\]]*\].*? to update hooks)?/;

/** Programs that only read, whatever they're given but for what WRITES has.
 *  Not printf: its `-v` runs a `$(…)` in the name it is given, quoted or not. */
const READS = new Set(["cd", "cat", "head", "tail", "grep", "egrep", "fgrep", "rg", "ls", "wc", "cut", "tr", "echo", "pwd", "stat", "du", "diff", "basename", "dirname", "realpath", "true"]);
/** rg runs a program of its own with these. */
const WRITES = /^--(?:pre|hostname-bin)(?:=|$)/;
/** What may stand outside quotes. Not `$`, a bracket, `<`, `>`, `#` or a
 *  backslash: each can run something, write, or change how the rest reads. */
const PLAIN = /[\w./~:,=+@%^*?-]/;
/** Redirects that only quiet it. */
const QUIET = /^(?:[12&]?>{1,2} ?\/dev\/null|2>&1)(?=$|[\s;|&])/;

/** The command with the rows the terminal wrapped put back together, and
 *  where each went on; null when a row may be a line of its own. A wrapped row
 *  keeps the space it broke at, and its first word wouldn't have fitted on the
 *  row before. */
function unwrapped(rows: string[]): { text: string; joins: Set<number> } | null {
  const width = Math.max(...rows.map((r) => r.length));
  let text = rows[0] ?? "";
  const joins = new Set<number>();
  for (let i = 1; i < rows.length; i++) {
    const first = /^ (\S+)/.exec(rows[i])?.[1];
    if (!first || rows[i - 1].length + 1 + first.length <= width) return null;
    joins.add(text.length + 1);
    text += rows[i];
  }
  return { text, joins };
}

/** Whether the word that starts a row, where only an argument can go, could be
 *  a command on a line of its own instead: all but a flag and a quoted name
 *  with a space in it ("Agent Notes/plan.md"). */
const mayRun = (word: string, quoted: boolean) => !word.startsWith("-") && !(quoted && /^[^/~.].*\s/.test(word));

/** The words of each program in a command that does nothing but read; null for
 *  any other. It follows the shell's quotes from the left, and turns down
 *  whatever it doesn't know. */
function readCalls(rows: string[]): string[][] | null {
  const got = unwrapped(rows);
  if (!got) return null;
  const { text, joins } = got;
  const calls: string[][] = [[]];
  let word: string | null = null;
  let quoted = false;
  let joined = false;
  /** A redirect started the row, so what's after it is still its first word. */
  let after = false;
  /** Ends the word, or says it can't be told from a command. */
  const endWord = (): boolean => {
    if (word === null) return true;
    const words = calls[calls.length - 1];
    if (joined && words.length && mayRun(word, quoted)) return false;
    words.push(word);
    word = null;
    after = false;
    return true;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (word === null && ch !== " ") [quoted, joined] = [ch === '"' || ch === "'", after || joins.has(i)];
    const quiet = QUIET.exec(text.slice(i))?.[0];
    if (quiet && word === null) {
      after = joined;
      i += quiet.length - 1;
    } else if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) return null;
      word = (word ?? "") + text.slice(i + 1, end);
      i = end;
    } else if (ch === '"') {
      word ??= "";
      for (i++; text[i] !== '"'; i++) {
        // `"$(…)"`, `"$HOME"` and backticks count; a pattern's last `$` doesn't.
        if (i >= text.length || text[i] === "`" || (text[i] === "$" && !/["\s|)]/.test(text[i + 1] ?? ""))) return null;
        if (text[i] === "\\") word += text[i++];
        word += text[i] ?? "";
      }
    } else if (ch === " ") {
      if (!endWord()) return null;
    } else if (ch === ";" || ch === "|" || (ch === "&" && text[i + 1] === "&")) {
      if (!endWord() || !calls[calls.length - 1].length) return null;
      if (ch !== ";" && text[i + 1] === ch) i++;
      calls.push([]);
    } else if (PLAIN.test(ch)) word = (word ?? "") + ch;
    else return null;
  }
  if (!endWord()) return null;
  // `ls;` ends in one.
  if (calls.length > 1 && !calls[calls.length - 1].length) calls.pop();
  return calls.every((c) => READS.has(c[0]) && !c.some((w) => WRITES.test(w))) ? calls : null;
}

/** Whether all a command does is read. */
export const onlyReads = (rows: string[]): boolean => !!readCalls(rows);

const tidy = (why: string) => why.replace(/(^|[\s(])\/(?:Users|home)\/[^/\s]+(?=\/)/g, "$1~");
const nameOf = (path: string) => path.replace(/\/+$/, "").split("/").pop()!.trim();
/** The path in a word: itself, or what a flag is given (`-f/x`, `--file=~/x`). */
const PATH = /^(?:--?[\w-]+=?|[^/~]*[=:])?((?:~|\.\.(?:\/|$)|\/).*)$/;
/** Whether a command that reads `place` goes anywhere else too. */
function elsewhere(calls: string[][], place: string): boolean {
  // `cd` alone goes home, and `cd -` back.
  if (calls.some((c) => c[0] === "cd" && (c.length < 2 || c[1].startsWith("-")))) return true;
  const paths = calls.flat().map((w) => PATH.exec(w)?.[1] ?? (/(?:^|\/)\.\.(?:\/|$)/.test(w) ? w : "")).filter(Boolean);
  const out = new Set(paths.map((p) => tidy(p).replace(/\/+$/, "")).filter((p) => /(?:^|\/)\.\.(?:\/|$)/.test(p) || (p !== place && !p.startsWith(`${place}/`))));
  // The only path outside is the one the guard means, however it's written.
  const [only] = out;
  const up = /^(?:\.\.\/)+(?=[^.])/.exec(only ?? "")?.[0].length;
  return out.size > 0 && !(paths.length === 1 && up && place.endsWith(`/${only.slice(up)}`));
}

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
  const calls = name && !/\s/.test(name) ? readCalls(command) : null;
  const ask = calls ? `Read ${name}${elsewhere(calls, tidy(path!).replace(/\/+$/, "")) ? " and more" : ""}?` : project ? `Go outside ${project}?` : "Go outside its worktree?";
  return { leave: { ask, why }, rest: [...foot.slice(0, at), ...(after ? [after] : [])] };
}
