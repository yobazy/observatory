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
  /** Which heredoc it reads: its number among `heredocs`' bodies. */
  held?: number;
  /** What it prints goes to a file, not to the call after it. */
  saves?: boolean;
  /** Read past a quote that never closes, so its words may not be what they
   *  seem. */
  unsure?: boolean;
}
export const FED = -1;

export const ROW_END = "\0";
export const whole = (word: string) => (word.endsWith(ROW_END) ? word.slice(0, -1) : word);

/** A heredoc's start: `<<EOF`, `<<-'EOF'`, `<<\EOF`. Not `<<<`, nor a shift
 *  in a sum. */
const HEREDOC = /(?<!<)<<-?[ \t]*(?:(["'])([^"'\n]+)\1|\\?([A-Za-z_][\w.-]*))/g;
const SUM = /\(\([^()]*\)\)/g;
/** What a heredoc's start is swapped for: its body's number. */
const HELD = /^\x01(\d+)\x01$/;
/** An end that is nothing else, for a heredoc whose start is off the screen. */
const LONE_END = /^\s*(?:[A-Z_]*EO[FTSLM]\d?[A-Z_]*|[A-Z]|PY|PYTHON|JS|TS|SQL|SH|BASH|MD|TXT|CSS|HTML|JSON|YAML|TOML|HEREDOC|SCRIPT|PATCH)\s*$/;

/** `text` without what its heredocs hold. Each of those goes on `held`, for
 *  the call that reads it to name by number. `above` is what one held whose
 *  start is off the screen: nothing says what it's for. */
export function heredocs(text: string, held: string[]): { shell: string; above: string[] } {
  let shell: string[] = [];
  let above: string[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (LONE_END.test(lines[i])) {
      above = lines.slice(0, i);
      shell = [];
      // The end of the `"$(cat <<EOF` it was in.
      if (i + 1 < lines.length) lines[i + 1] = lines[i + 1].replace(/^\s*\)"?/, "");
      continue;
    }
    let line = "";
    let from = 0;
    let to = i;
    for (const m of lines[i].replace(SUM, (sum) => " ".repeat(sum.length)).matchAll(HEREDOC)) {
      const mark = m[2] ?? m[3];
      // In a quoted command the quote can close right after it: `EOF"`.
      const ends = (l: string) => l.trim() === mark || (l.trimStart().startsWith(mark) && /^["'`)]/.test(l.trimStart().slice(mark.length)));
      const end = lines.findIndex((l, n) => n > to && ends(l));
      line += `${lines[i].slice(from, m.index)}<<\x01${held.length}\x01`;
      from = m.index + m[0].length;
      held.push(lines.slice(to + 1, end < 0 ? lines.length : end).join("\n"));
      to = end < 0 ? lines.length : end;
      if (end >= 0 && lines[end].trim() !== mark) {
        // What's after it is still the command's.
        lines[end] = lines[end].trimStart().slice(mark.length);
        to--;
        break;
      }
    }
    shell.push(line + lines[i].slice(from));
    i = to;
  }
  return { shell: shell.join("\n"), above };
}

/** Where the double quote opened before `from` closes. */
function unquoted(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === '"') return i;
    else if (text[i] === "$" && text[i + 1] === "(") i = closing(text, i + 2);
  }
  return text.length;
}

/** Where the bracket opened before `from` closes. */
function closing(text: string, from: number): number {
  let depth = 1;
  for (let i = from; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === '"') i = unquoted(text, i + 1);
    else if (text[i] === "'") {
      const end = text.indexOf("'", i + 1);
      if (end > 0) i = end;
    } else if (text[i] === "(") depth++;
    else if (text[i] === ")" && !--depth) return i;
  }
  return text.length;
}

/** Words a command can follow, so a bracket after one holds commands. */
const BEFORE = /^(?:then|do|else|elif|if|while|until|!|time|\{)$/;

/** The calls of `text`. When a quote in it never closes it's `open`, and the
 *  calls are those before the quote. With `loose`, an apostrophe inside a word
 *  ("it's") is a letter. */
function read(text: string, depth: number, loose = false): { calls: Call[]; open: boolean } {
  const calls: Call[] = [];
  let call: Call = { words: [], piped: false, inner: [] };
  let word: string | null = null;
  // A file a redirect names, not an argument.
  let file = false;
  // That redirect is what it reads, not where it writes.
  let feeds = false;
  // Brackets around commands, not yet closed.
  let brackets = 0;
  const endWord = (row = false) => {
    const held = file && word !== null ? HELD.exec(word) : null;
    if (held) call.held = Number(held[1]);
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
  const cutShort = () => {
    word = null;
    endCall();
    return { calls, open: true };
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !(loose && /[A-Za-z]/.test(text[i - 1] ?? "") && /[A-Za-z]/.test(text[i + 1] ?? ""))) {
      let end = text.indexOf("'", i + 1);
      // Only `$'…'` can hold a quote of its own.
      if (text[i - 1] === "$") while (end > 0 && text[end - 1] === "\\") end = text.indexOf("'", end + 1);
      if (end < 0) return cutShort();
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
      if (i >= text.length) return cutShort();
      if (text[i + 1] === "\n") endWord();
    } else if (ch === "\\") word = (word ?? "") + (text[++i] ?? "");
    else if (ch === "$" && text[i + 1] === "(") i = within(i + 2);
    else if ((ch === "<" || ch === ">") && text[i + 1] === "(") i = within(i + 2);
    else if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      if (end < 0) return cutShort();
      holds(shellCalls(text.slice(i + 1, end), depth + 1));
      word = `${word ?? ""}$()`;
      i = end;
    } else if (ch === ">" || ch === "<" || (ch === "&" && text[i + 1] === ">")) {
      // The number in `2>` is the redirect's.
      const errors = word === "2";
      if (word !== null && /^\d$/.test(word)) word = null;
      endWord();
      feeds = ch === "<";
      if (!feeds && !errors) call.saves = true;
      while (/[<>&|-]/.test(text[i + 1] ?? "")) i++;
      file = true;
    } else if (ch === "\n") {
      endWord(true);
      // No command starts with a flag: the row above was wrapped.
      if (!/^\s*--?[A-Za-z]/.test(text.slice(i + 1, i + 200))) endCall();
    } else if (ch === "|" && text[i + 1] !== "|") {
      endCall(true);
      if (text[i + 1] === "&") i++;
    } else if (ch === "(") {
      const last = word ?? call.words.at(-1);
      if (last === undefined || (word === null && BEFORE.test(last))) {
        endCall();
        brackets++;
        continue;
      }
      // After any other word it holds no commands: a list, a pattern, a
      // function's name, another language's call.
      const end = closing(text, i + 1);
      if (!text.slice(i + 1, end).trim() && end < text.length) call.words = [];
      else call.words.push(`${word ?? ""}(`);
      word = null;
      if (end < text.length) i = end;
      if (!last.endsWith("=")) endCall();
    } else if (ch === ")") {
      // One that closes nothing ends a `case` pattern: `stop|kill)`.
      if (!brackets) {
        word = null;
        call.words = [];
        for (let piped = call.piped; piped && calls.length; ) piped = calls.pop()!.piped;
      } else brackets--;
      endCall();
    } else if (/[;&|]/.test(ch)) endCall();
    else if (/\s/.test(ch)) endWord();
    else if (ch === "#" && word === null) {
      const end = text.indexOf("\n", i);
      i = (end < 0 ? text.length : end) - 1;
    } else word = (word ?? "") + ch;
  }
  endCall();
  return { calls, open: false };
}

const DEEPEST = 5;

const unsure = (calls: Call[]) => calls.map((c) => ({ ...c, unsure: true }));

/** Every call in `text`, in order. A script that isn't shell, or has lost its
 *  top, can hold a quote that never closes. Then it's read with its apostrophes
 *  as letters, or up to that quote, and never with a quote's own words as
 *  commands. */
export function shellCalls(text: string, depth = 0): Call[] {
  if (depth > DEEPEST) return [];
  const got = read(text, depth);
  if (!got.open) return got.calls;
  // Only at the top: each level read again would double the work under it.
  if (!depth) {
    const loose = read(text, depth, true);
    if (!loose.open) return unsure(loose.calls);
    // It may start inside a quote opened off the screen, so what looks like a
    // command may be words, and nothing tells which.
    if (text.includes("\n") && ['"', "'"].some((q) => !read(q + text, depth).open)) return [];
  }
  return unsure(got.calls);
}
