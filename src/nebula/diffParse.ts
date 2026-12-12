// `git diff` from git.rs as files, hunks and numbered lines: the parsing
// half of diff.ts, free of the app so the phone app (mobile/) shares it and
// its tests run under plain Node.

export type LineKind = "add" | "del" | "ctx";

export interface DiffLine {
  kind: LineKind;
  text: string;
  /** Line numbers on each side; null on the side the line isn't on. */
  old: number | null;
  new: number | null;
}

export interface Hunk {
  header: string;
  lines: DiffLine[];
}

export type FileStatus = "added" | "deleted" | "modified" | "renamed" | "untracked";

export interface DiffFile {
  path: string;
  oldPath: string | null;
  status: FileStatus;
  binary: boolean;
  /** Untracked and over the size cap: not read. */
  tooBig: boolean;
  insertions: number;
  deletions: number;
  hunks: Hunk[];
}

export interface RawDiff {
  patch: string;
  untracked: { path: string; text: string | null; size: number; tooBig?: boolean }[];
  truncated: boolean;
  against: string;
}

const ESCAPES: Record<string, number> = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, '"': 34, "\\": 92 };

/** A path as git writes it: bare, or C-quoted with octal escapes for bytes
 *  (quotePath is off, but quotes, backslashes and control characters are
 *  still escaped). The trailing tab git adds after a name with spaces goes. */
export function unquote(p: string): string {
  p = p.replace(/\t$/, "");
  if (!(p.length >= 2 && p.startsWith('"') && p.endsWith('"'))) return p;
  const body = p.slice(1, -1);
  const bytes: number[] = [];
  const enc = new TextEncoder();
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== "\\") {
      bytes.push(...enc.encode(body[i]));
      continue;
    }
    const n = body[++i] ?? "";
    if (/[0-7]/.test(n)) {
      const oct = body.slice(i, i + 3).match(/^[0-7]{1,3}/)![0];
      bytes.push(parseInt(oct, 8));
      i += oct.length - 1;
    } else bytes.push(ESCAPES[n] ?? n.charCodeAt(0));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

const stripPrefix = (p: string) => unquote(p).replace(/^[ab]\//, "");

/** The path in a `diff --git a/X b/X` header whose X has spaces (so the
 *  two halves can't be split on whitespace): the halves are the same when
 *  nothing was renamed, which is the only case that needs this. */
function headerPath(rest: string): string {
  const quoted = rest.match(/^("(?:[^"\\]|\\.)*"|\S+) ("(?:[^"\\]|\\.)*"|\S+)$/);
  if (quoted) return stripPrefix(quoted[2]);
  const half = (rest.length - 1) / 2;
  if (Number.isInteger(half) && rest[half] === " " && rest.slice(2, half) === rest.slice(half + 3)) return rest.slice(2, half);
  return stripPrefix(rest.split(" ").pop() ?? rest);
}

/** Parse `git diff` output. Lenient: an unexpected line ends a hunk rather
 *  than failing the whole diff. */
export function parsePatch(patch: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let hunk: Hunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const path = headerPath(line.slice(11));
      file = { path, oldPath: null, status: "modified", binary: false, tooBig: false, insertions: 0, deletions: 0, hunks: [] };
      files.push(file);
      hunk = null;
      continue;
    }
    if (!file) continue;
    if (!hunk) {
      if (line.startsWith("new file mode")) file.status = "added";
      else if (line.startsWith("deleted file mode")) file.status = "deleted";
      else if (line.startsWith("rename from ")) {
        file.status = "renamed";
        file.oldPath = unquote(line.slice(12));
      } else if (line.startsWith("rename to ")) file.path = unquote(line.slice(10));
      else if (line.startsWith("Binary files ")) file.binary = true;
      else if (line.startsWith("--- ") && !line.startsWith("--- /dev/null")) file.path = stripPrefix(line.slice(4));
      else if (line.startsWith("+++ ") && !line.startsWith("+++ /dev/null")) file.path = stripPrefix(line.slice(4));
    }
    const h = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (h) {
      oldNo = Number(h[1]);
      newNo = Number(h[2]);
      hunk = { header: line, lines: [] };
      file.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    const c = line[0];
    if (c === "+") {
      hunk.lines.push({ kind: "add", text: line.slice(1), old: null, new: newNo++ });
      file.insertions++;
    } else if (c === "-") {
      hunk.lines.push({ kind: "del", text: line.slice(1), old: oldNo++, new: null });
      file.deletions++;
    } else if (c === " ") {
      hunk.lines.push({ kind: "ctx", text: line.slice(1), old: oldNo++, new: newNo++ });
    } else if (c !== "\\") {
      // "\ No newline at end of file" is noise; anything else ends the hunk.
      hunk = null;
    }
  }
  return files;
}

export function untrackedFile(u: RawDiff["untracked"][number]): DiffFile {
  const text = u.text ?? "";
  const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text ? text.split("\n") : [];
  return {
    path: u.path,
    oldPath: null,
    status: "untracked",
    binary: u.text === null && !u.tooBig,
    tooBig: !!u.tooBig,
    insertions: lines.length,
    deletions: 0,
    hunks: lines.length
      ? [{ header: `@@ -0,0 +1,${lines.length} @@`, lines: lines.map((t, i) => ({ kind: "add", text: t, old: null, new: i + 1 })) }]
      : [],
  };
}
