// The programs a shell command would run, each with its arguments, so what
// stands out in it (askFlags.ts) is read off the right word: the address a
// curl goes to, not one in a header, and a flag of this command, not the
// next's. It reads what an agent's screen shows, wrapped rows and all, and is
// no shell: what it can't follow it leaves out.

export interface Call {
  /** The program first. A word that ran to the end of its row ends in ROW_END:
   *  the terminal may have wrapped it, so it may not be all there. */
  words: string[];
  /** It reads what the call before it writes. */
  piped: boolean;
  /** What it runs inside its own words: `$(…)`, `<(…)`. `at` is the word whose
   *  start it is, FED when it's what the call reads, null anywhere else. */
  inner: { at: number | null; calls: Call[] }[];
}
export const FED = -1;

export const ROW_END = "\0";
export const whole = (word: string) => (word.endsWith(ROW_END) ? word.slice(0, -1) : word);

/** A heredoc's start: `<<EOF`, `<<-'EOF'`. Not `<<<`, nor a shift in a sum. */
const HEREDOC = /(?:^|[^<])<<-?\s*(["']?)([A-Za-z_]\w*)\1/;
const SUM = /\(\([^()]*\)\)/g;

/** `text` without what its heredocs hold, and each of those with the line
 *  that takes it. */
export function heredocs(text: string): { shell: string; held: { by: string; body: string }[] } {
  const shell: string[] = [];
  const held: { by: string; body: string }[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    shell.push(lines[i]);
    const mark = HEREDOC.exec(lines[i].replace(SUM, " "))?.[2];
    if (!mark) continue;
    const end = lines.findIndex((l, n) => n > i && l.trim() === mark);
    const to = end < 0 ? lines.length : end;
    held.push({ by: lines[i], body: lines.slice(i + 1, to).join("\n") });
    i = to;
  }
  return { shell: shell.join("\n"), held };
}

/** Where the bracket opened before `from` closes. */
function closing(text: string, from: number): number {
  let depth = 1;
  for (let i = from; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "'") {
      const end = text.indexOf("'", i + 1);
      if (end > 0) i = end;
    } else if (text[i] === "(") depth++;
    else if (text[i] === ")" && !--depth) return i;
  }
  return text.length;
}

/** The calls of `text`; null when a quote in it never closes. */
function read(text: string, depth: number): Call[] | null {
  const calls: Call[] = [];
  let call: Call = { words: [], piped: false, inner: [] };
  let word: string | null = null;
  // A file a redirect names, not an argument.
  let file = false;
  // That redirect is what it reads, not where it writes.
  let feeds = false;
  const endWord = (row = false) => {
    if (word !== null && !file) call.words.push(row ? word + ROW_END : word);
    if (word !== null) file = false;
    word = null;
  };
  const endCall = (pipes = false) => {
    endWord();
    file = false;
    if (call.words.length || call.inner.length) calls.push(call);
    call = { words: [], piped: pipes, inner: [] };
  };
  const holds = (calls: Call[]) => call.inner.push({ at: word ? null : file ? (feeds ? FED : null) : call.words.length, calls });
  const within = (from: number): number => {
    const end = closing(text, from);
    holds(shellCalls(text.slice(from, end), depth + 1));
    word = `${word ?? ""}$()`;
    return end;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) return null;
      word = (word ?? "") + text.slice(i + 1, end);
      i = end;
      if (text[i + 1] === "\n") endWord();
    } else if (ch === '"') {
      word ??= "";
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === "\\" && i + 1 < text.length) word += text[++i];
        else if (text[i] === "$" && text[i + 1] === "(") i = within(i + 2);
        else word += text[i];
      }
      if (i >= text.length) return null;
      if (text[i + 1] === "\n") endWord();
    } else if (ch === "\\") word = (word ?? "") + (text[++i] ?? "");
    else if (ch === "$" && text[i + 1] === "(") i = within(i + 2);
    else if ((ch === "<" || ch === ">") && text[i + 1] === "(") i = within(i + 2);
    else if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      if (end < 0) return null;
      holds(shellCalls(text.slice(i + 1, end), depth + 1));
      word = `${word ?? ""}$()`;
      i = end;
    } else if (ch === ">" || ch === "<" || (ch === "&" && text[i + 1] === ">")) {
      // The number in `2>` is the redirect's.
      if (word !== null && /^\d$/.test(word)) word = null;
      endWord();
      feeds = ch === "<";
      while (/[<>&|-]/.test(text[i + 1] ?? "")) i++;
      file = true;
    } else if (ch === "\n") {
      endWord(true);
      // No command starts with a flag: the row above was wrapped.
      if (!/^\s*--?[A-Za-z]/.test(text.slice(i + 1, i + 200))) endCall();
    } else if (ch === "|" && text[i + 1] !== "|") {
      endCall(true);
      if (text[i + 1] === "&") i++;
    } else if (/[;&|()]/.test(ch)) endCall();
    else if (/\s/.test(ch)) endWord();
    else if (ch === "#" && word === null) {
      const end = text.indexOf("\n", i);
      i = (end < 0 ? text.length : end) - 1;
    } else word = (word ?? "") + ch;
  }
  endCall();
  return calls;
}

const DEEPEST = 5;

/** Every call in `text`, in order. A script that isn't shell, or has lost its
 *  top, can hold a quote that never closes: then each row is read alone. */
export function shellCalls(text: string, depth = 0): Call[] {
  // Each level can be read twice, so one nested without end would never finish.
  if (depth > DEEPEST) return [];
  return read(text, depth) ?? text.split("\n").flatMap((row) => read(row, depth) ?? read(row.replace(/["'`]/g, " "), depth) ?? []);
}
