// What a step changed, as the Read view draws it: transcript.rs sends an
// edit as lines ("- old", "+ new", "  same"), with "@@ -11,3 +11,4 @@" ahead
// of each hunk when the CLI logged where it landed. Read here into numbered
// rows, counted, and rolled up per turn. Kept free of the app so its tests
// run under plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/native-chat/tools/native-chat-edit-model.ts,
// src/renderer/src/components/native-chat/tools/diffs/NativeChatTurnDiffRollup.tsx

import { textCache } from "./textCache.ts";
import { EDITS, type Entry, type TStep } from "./transcript.ts";

export interface DiffRow {
  kind: "add" | "del" | "same" | "gap";
  text: string;
  /** Its line in the file, when the log said where the change landed: the
   *  old file's for a removed line, the new file's otherwise. */
  line: number | null;
}

export interface StepDiff {
  rows: DiffRow[];
  added: number;
  removed: number;
  /** Lines were cut off the end of it. */
  truncated: boolean;
  /** The rows have their real line numbers. */
  numbered: boolean;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const MORE = /^… \d+ more lines?$/;

/** Read a step's diff lines, once per diff (textCache): the Read view asks
 *  on every render. What it returns is shared, so leave it as it is. */
export const parseStepDiff = textCache(readStepDiff);

function readStepDiff(detail: string): StepDiff {
  const rows: DiffRow[] = [];
  let added = 0;
  let removed = 0;
  let truncated = false;
  let numbered = false;
  let oldNo = 0;
  let newNo = 0;
  for (const l of detail.split("\n")) {
    const hunk = HUNK.exec(l);
    if (hunk) {
      // A jump between hunks is lines not shown.
      if (rows.length) rows.push({ kind: "gap", text: "", line: null });
      numbered = true;
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      continue;
    }
    if (MORE.test(l)) {
      truncated = true;
      continue;
    }
    // Between the edits of a MultiEdit.
    if (l === "…") {
      rows.push({ kind: "gap", text: "", line: null });
      continue;
    }
    const sign = l[0];
    const text = l.slice(2);
    if (sign === "+") {
      added++;
      rows.push({ kind: "add", text, line: numbered ? newNo++ : null });
    } else if (sign === "-") {
      removed++;
      rows.push({ kind: "del", text, line: numbered ? oldNo++ : null });
    } else {
      rows.push({ kind: "same", text: l.startsWith("  ") ? text : l, line: numbered ? newNo : null });
      oldNo++;
      newNo++;
    }
  }
  return { rows, added, removed, truncated, numbered };
}

/** The diff as a patch to paste: "+new", "-old", " same". */
export function patchText(d: StepDiff): string {
  return d.rows
    .filter((r) => r.kind !== "gap")
    .map((r) => `${r.kind === "add" ? "+" : r.kind === "del" ? "-" : " "}${r.text}`)
    .join("\n");
}

/** How wide the line-number gutter is, in characters: none when the
 *  numbers aren't known, since made-up ones would read as the file's. */
export function gutterChars(d: StepDiff): number {
  if (!d.numbered) return 0;
  const widest = d.rows.reduce((max, r) => Math.max(max, r.line ?? 0), 0);
  return Math.max(3, String(widest).length + 1);
}

export interface ChangedFile {
  path: string;
  added: number;
  removed: number;
  truncated: boolean;
  /** The steps that changed it, in order. */
  steps: TStep[];
}

/** Every file a turn's steps changed, in the order first changed, with what
 *  each change added and removed. A file whose changes the log doesn't show
 *  as lines (a NotebookEdit, an empty Write) isn't listed: "+0 −0" would
 *  say nothing changed. Its step still shows among the turn's steps. */
export function changedFiles(entries: Entry[]): ChangedFile[] {
  return allChanged(entries).filter((f) => f.added + f.removed > 0);
}

function allChanged(entries: Entry[]): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  for (const e of entries)
    for (const s of e.steps) {
      if (!EDITS.has(s.tool) || s.ok === false || !s.target) continue;
      const f = files.get(s.target) ?? { path: s.target, added: 0, removed: 0, truncated: false, steps: [] };
      if (s.detail) {
        const d = parseStepDiff(s.detail);
        f.added += d.added;
        f.removed += d.removed;
        f.truncated ||= d.truncated;
      }
      f.steps.push(s);
      files.set(s.target, f);
    }
  return [...files.values()];
}

/** How many of a turn's changed files show before "Show N more". */
export const FILE_LIMIT = 5;
