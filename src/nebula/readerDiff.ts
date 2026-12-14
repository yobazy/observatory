// What a step changed, as the Read view draws it: transcript.rs sends an
// edit as lines ("- old", "+ new", "  same"), with "@@ -11,3 +11,4 @@" ahead
// of each hunk when the CLI logged where it landed, and a first line saying
// when the file is new ("new file"), gone ("deleted file") or moved
// ("rename from <old path>"). Read here into numbered rows, counted, and
// turned into the patch the diff library draws. Kept free of the app so its
// tests run under plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/native-chat/tools/native-chat-edit-model.ts,
// src/renderer/src/components/native-chat/tools/diffs/native-chat-edit-file-diff.ts

import { textCache } from "./textCache.ts";

export interface DiffRow {
  kind: "add" | "del" | "same" | "gap";
  text: string;
  /** Its line in the file, when the log said where the change landed: the
   *  old file's for a removed line, the new file's otherwise. */
  line: number | null;
  /** Its line in the old file and in the new, when known: a removed line
   *  has no new one, an added line no old one. */
  old: number | null;
  new: number | null;
}

/** What an edit did to its file. */
export type ChangeKind = "added" | "deleted" | "renamed" | "edited";

export interface StepDiff {
  rows: DiffRow[];
  added: number;
  removed: number;
  /** Lines were cut off the end of it. */
  truncated: boolean;
  /** The rows have their real line numbers. */
  numbered: boolean;
  kind: ChangeKind;
  /** Where a moved file was before. */
  from: string | null;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const MORE = /^… \d+ more lines?$/;
const RENAME = /^rename from (.+)$/;

/** Read a step's diff lines, once per diff (textCache): the Read view asks
 *  on every render. What it returns is shared, so leave it as it is. */
export const parseStepDiff = textCache(readStepDiff);

function readStepDiff(detail: string): StepDiff {
  const rows: DiffRow[] = [];
  let added = 0;
  let removed = 0;
  let truncated = false;
  let numbered = false;
  let kind: ChangeKind = "edited";
  let from: string | null = null;
  let oldNo = 0;
  let newNo = 0;
  const lines = detail.split("\n");
  // The file's own lines come after what's said of the file.
  let at = 0;
  for (; at < lines.length; at++) {
    const l = lines[at];
    const moved = RENAME.exec(l);
    if (l === "new file") kind = "added";
    else if (l === "deleted file") kind = "deleted";
    else if (moved) {
      kind = "renamed";
      from = moved[1];
    } else break;
  }
  for (const l of lines.slice(at)) {
    const hunk = HUNK.exec(l);
    if (hunk) {
      // A jump between hunks is lines not shown.
      if (rows.length) rows.push({ kind: "gap", text: "", line: null, old: null, new: null });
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
      rows.push({ kind: "gap", text: "", line: null, old: null, new: null });
      continue;
    }
    const sign = l[0];
    const text = l.slice(2);
    if (sign === "+") {
      added++;
      const n = numbered ? newNo++ : null;
      rows.push({ kind: "add", text, line: n, old: null, new: n });
    } else if (sign === "-") {
      removed++;
      const n = numbered ? oldNo++ : null;
      rows.push({ kind: "del", text, line: n, old: n, new: null });
    } else {
      const [o, n] = numbered ? [oldNo, newNo] : [null, null];
      rows.push({ kind: "same", text: l.startsWith("  ") ? text : l, line: n, old: o, new: n });
      oldNo++;
      newNo++;
    }
  }
  return { rows, added, removed, truncated, numbered, kind, from };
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

type Region = DiffRow[];
interface HunkStart {
  old: number;
  new: number;
}

/** The rows between gaps. */
function regionsOf(rows: DiffRow[]): Region[] {
  const out: Region[] = [[]];
  for (const r of rows) {
    if (r.kind === "gap") out.push([]);
    else out[out.length - 1].push(r);
  }
  return out.filter((r) => r.length > 0);
}

const oldSide = (r: Region) => r.filter((l) => l.kind !== "add");
const newSide = (r: Region) => r.filter((l) => l.kind !== "del");

/** Where each region starts in the old and new file, from its rows' real
 *  numbers; null when any is unknown or they run backwards, which a patch
 *  can't hold. A side with no rows (all added, all removed) resumes past as
 *  many unchanged lines as the other side skipped. */
function knownStarts(regions: Region[]): HunkStart[] | null {
  const starts: HunkStart[] = [];
  let oldEnd = 0;
  let newEnd = 0;
  for (const region of regions) {
    const olds = oldSide(region).map((r) => r.old);
    const news = newSide(region).map((r) => r.new);
    if (olds.some((n) => n === null) || news.some((n) => n === null)) return null;
    const firstOld = olds[0] as number | undefined;
    const firstNew = news[0] as number | undefined;
    const oldStart = firstOld ?? oldEnd + ((firstNew ?? newEnd) - newEnd);
    const newStart = firstNew ?? newEnd + (oldStart - oldEnd);
    if (oldStart <= oldEnd || newStart <= newEnd) return null;
    starts.push({ old: oldStart, new: newStart });
    oldEnd = oldStart + olds.length - 1;
    newEnd = newStart + news.length - 1;
  }
  return starts;
}

/** Positions for rows with none, one skipped line between regions so the
 *  break between them still draws. */
function madeUpStarts(regions: Region[]): HunkStart[] {
  let oldNext = 1;
  let newNext = 1;
  return regions.map((region) => {
    const start = { old: oldNext, new: newNext };
    oldNext += oldSide(region).length + 1;
    newNext += newSide(region).length + 1;
    return start;
  });
}

// A side with no rows names the line before it, as `diff -u` does.
const range = (start: number, count: number) => `${count === 0 ? Math.max(0, start - 1) : start},${count}`;

export interface DiffPatch {
  /** A unified patch of the rows, in the order the edit gave them. */
  text: string;
  /** Its hunks sit where the change landed, so its line numbers are the
   *  file's and can show. Otherwise they're made up and stay hidden. */
  numbered: boolean;
}

/** The rows as a unified patch for the diff library, or null for a change
 *  with no rows (a moved file's rename alone, an empty file). */
export function diffPatch(d: StepDiff): DiffPatch | null {
  const regions = regionsOf(d.rows);
  if (!regions.length) return null;
  const known = d.numbered ? knownStarts(regions) : null;
  const starts = known ?? madeUpStarts(regions);
  // The parser takes a leading hunk for a file header unless real headers come first.
  const out = ["--- a", "+++ b"];
  regions.forEach((region, i) => {
    out.push(`@@ -${range(starts[i].old, oldSide(region).length)} +${range(starts[i].new, newSide(region).length)} @@`);
    for (const r of region) out.push(`${r.kind === "add" ? "+" : r.kind === "del" ? "-" : " "}${r.text}`);
  });
  return { text: `${out.join("\n")}\n`, numbered: known !== null };
}

/** How many characters a diff holds, both sides: past ~4,000 it's coloured
 *  off the main thread. */
export const diffChars = (d: StepDiff) => d.rows.reduce((n, r) => n + r.text.length, 0);
