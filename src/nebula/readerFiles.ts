// What a finished turn changed, file by file: its edits rolled up per file,
// with its subagents' edits counted in, a file named relatively and
// absolutely kept as one, and files a plain `rm` or `mv` removed or moved.
// Kept free of the app so its tests run under plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/native-chat/tools/native-chat-turn-diffs.ts,
// src/renderer/src/components/native-chat/tools/diffs/use-native-chat-turn-diffs.ts,
// src/renderer/src/components/native-chat/files/NativeChatFileCard.tsx

import { languageLabel } from "./codeBlocks.ts";
import { parseStepDiff, type ChangeKind } from "./readerDiff.ts";
import { EDITS, type Entry, type TStep } from "./transcript.ts";

export interface ChangedFile {
  /** Where it is now, absolute when the thread's folder is known: the same
   *  file named two ways is one row. */
  path: string;
  /** Where a moved file was. */
  from: string | null;
  kind: ChangeKind;
  added: number;
  removed: number;
  truncated: boolean;
  /** The steps that changed it with lines to show, in order. */
  steps: TStep[];
}

/** How many of a turn's changed files show before "Show N more". */
export const FILE_LIMIT = 5;

/** `path` made absolute against `root` when it's relative, with "./",
 *  "a/../" and doubled slashes taken out, so each spelling of a file is the
 *  same key. */
export function fileKey(path: string, root: string): string {
  const whole = path.startsWith("/") || !root ? path : `${root.replace(/\/+$/, "")}/${path}`;
  const out: string[] = [];
  for (const part of whole.split("/")) {
    if (part === "." || (part === "" && out.length > 0)) continue;
    if (part === ".." && out.length > 1 && out[out.length - 1] !== "..") out.pop();
    else out.push(part);
  }
  return out.join("/") || "/";
}

/** `path` inside `root` as the rest of it, else as it is. */
export const relativeTo = (path: string, root: string) =>
  root && path.startsWith(`${root.replace(/\/+$/, "")}/`) ? path.slice(root.replace(/\/+$/, "").length + 1) : path;

/** What a file is, by its name: "TypeScript", "Markdown", else its
 *  extension ("LOCK"), else "File". */
export function fileType(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return "File";
  const ext = name.slice(dot + 1).toLowerCase();
  const label = languageLabel(ext);
  return label === ext ? ext.toUpperCase() : label;
}

/** A file a command removed or moved. */
export interface FileOp {
  kind: "deleted" | "renamed";
  path: string;
  from?: string;
}

// Anything a shell would expand, join or redirect: those are left alone.
// So is a command the log cut short ("…"): its last name isn't whole.
const SHELLY = /[;&|<>`$(){}*?[\]~\\\n…]/;
const QUOTED = /^(['"])([^'"]*)\1$/;
const QUIET_FLAGS = new Set(["-f", "-v", "-q", "-fv", "-vf", "--force", "--verbose", "--quiet"]);

/** The files a plain `rm`, `git rm`, `mv` or `git mv` removed or moved,
 *  named as the command wrote them. Anything else (a pipe, a glob, a
 *  variable, a recursive remove, `--cached`) says nothing: a guess would
 *  list a folder or a file that wasn't touched. */
export function fileOps(command: string): FileOp[] {
  if (SHELLY.test(command)) return [];
  const words: string[] = [];
  for (const w of command.trim().split(/\s+/)) {
    const q = QUOTED.exec(w);
    if (q) words.push(q[2]);
    else if (/['"]/.test(w)) return [];
    else words.push(w);
  }
  const at = words[0] === "git" ? 1 : 0;
  const verb = words[at];
  const rest = words.slice(at + 1).filter((w) => w !== "--");
  const flags = rest.filter((w) => w.startsWith("-"));
  const paths = rest.filter((w) => !w.startsWith("-") && w);
  // Only flags that change nothing about what's removed or moved: a dry run
  // (`git rm -n`), a recursive remove or a target folder (`mv -t`) would.
  if (flags.some((f) => !QUIET_FLAGS.has(f))) return [];
  if (verb === "rm") return paths.map((path) => ({ kind: "deleted", path }));
  if (verb === "mv" && paths.length === 2) {
    const [from, to] = paths;
    const base = from.slice(from.lastIndexOf("/") + 1);
    const toName = to.replace(/\/+$/, "").slice(to.replace(/\/+$/, "").lastIndexOf("/") + 1);
    // Into a folder: "mv a.ts src/" or "mv a.ts src", a name with no
    // extension where the file had one.
    const intoDir = to.endsWith("/") || (base.includes(".") && !toName.includes("."));
    return [{ kind: "renamed", from, path: intoDir ? `${to.replace(/\/+$/, "")}/${base}` : to }];
  }
  return [];
}

/** Every file a turn's steps changed, in the order first changed. A
 *  subagent's edits (`subs`, by its call's id) count where its call is. Each
 *  step counts once, by its id: a fork's log starts with a copy of its
 *  parent's, its own call included, so its steps would count twice and its
 *  call lead back to itself, without end (Maximum call stack size). An
 *  edit whose change the log doesn't show as lines (a NotebookEdit, an
 *  empty Write) isn't listed: "+0 −0" would say nothing changed. A new,
 *  deleted or moved file is, lines or not. */
export function changedFiles(entries: Entry[], root = "", subs?: Map<string, Entry[]>): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  const entry = (key: string): ChangedFile => {
    let f = files.get(key);
    if (!f) files.set(key, (f = { path: key, from: null, kind: "edited", added: 0, removed: 0, truncated: false, steps: [] }));
    return f;
  };
  /** `from` moved to `to`: its row goes with it. */
  const move = (from: string, to: string) => {
    const was = files.get(from);
    files.delete(from);
    const f = entry(to);
    if (was) {
      f.added += was.added;
      f.removed += was.removed;
      f.truncated ||= was.truncated;
      f.steps = [...was.steps, ...f.steps];
    }
    f.from = was?.from ?? from;
    f.kind = was?.kind === "added" ? "added" : "renamed";
    return f;
  };
  const seen = new Set<string>();
  const walk = (list: Entry[]) => {
    for (const e of list)
      for (const s of e.steps) {
        if (s.id) {
          if (seen.has(s.id)) continue;
          seen.add(s.id);
        }
        const inner = s.id ? subs?.get(s.id) : undefined;
        if (inner) walk(inner);
        if (s.ok === false) continue;
        if (s.tool === "Bash") {
          // A command still running may not have done it yet.
          if (s.ok !== true) continue;
          for (const op of fileOps(s.target)) {
            const path = fileKey(op.path, root);
            if (op.kind === "renamed") move(fileKey(op.from!, root), path);
            else entry(path).kind = "deleted";
          }
          continue;
        }
        if (!EDITS.has(s.tool) || !s.target) continue;
        const d = s.detail ? parseStepDiff(s.detail) : null;
        const path = fileKey(s.target, root);
        const f = d?.kind === "renamed" && d.from ? move(fileKey(d.from, root), path) : entry(path);
        if (d) {
          f.added += d.added;
          f.removed += d.removed;
          f.truncated ||= d.truncated;
          if (d.kind === "deleted") f.kind = "deleted";
          // New in this turn stays new through later edits; written again
          // after it was removed, it was there before the turn.
          else if (d.kind === "added") f.kind = f.kind === "deleted" ? "edited" : f.steps.length ? f.kind : "added";
          else if (f.kind === "deleted") f.kind = "edited";
          if (d.rows.length) f.steps.push(s);
        }
      }
  };
  walk(entries);
  return [...files.values()].filter((f) => f.added + f.removed > 0 || f.kind !== "edited");
}
