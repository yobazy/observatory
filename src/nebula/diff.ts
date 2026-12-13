// A checkout's changes for the review view: `git diff` from git.rs, parsed
// into files, hunks and numbered lines (diffParse.ts), where the view needs them.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { getState, setState } from "./store";
import type { Worktree } from "./types";
import { parsePatch, untrackedFile, type DiffFile, type DiffLine, type RawDiff } from "./diffParse.ts";
export { parsePatch, unquote, type DiffFile, type DiffLine, type FileStatus, type Hunk, type LineKind } from "./diffParse.ts";

export interface Diff {
  files: DiffFile[];
  truncated: boolean;
  against: string;
}

/** Show the review view for a checkout; `fromAgent` is the thread it was
 *  opened from, when it was. */
export function openReview(worktreeId: string, fromAgent: string | null = null) {
  setState({ view: "review", review: worktreeId, reviewFrom: fromAgent });
}

/** The main checkout's branch: what "the whole branch" is measured from. */
export function baseBranch(wt: Worktree): string | null {
  const main = Object.values(getState().worktrees).find((w) => w.project_id === wt.project_id && w.is_main);
  return main && main.id !== wt.id ? main.branch : null;
}

export async function loadDiff(wt: Worktree, scope: "uncommitted" | "branch"): Promise<Diff> {
  const base = scope === "branch" ? baseBranch(wt) : null;
  const raw: RawDiff = isPreview()
    ? (await import("./mock")).mockDiff(wt.id, scope)
    : await invoke<RawDiff>("git_diff", { path: wt.path, base });
  const files = [...parsePatch(raw.patch), ...raw.untracked.map(untrackedFile)];
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, truncated: raw.truncated, against: raw.against };
}

// ---- review comments ----

export interface ReviewComment {
  id: string;
  path: string;
  /** The line it's on (new side, else old), or null for the file as a whole. */
  line: number | null;
  side: "new" | "old";
  /** The line's text, so the agent can find it if the numbers moved. */
  quote: string;
  text: string;
}

/** Comments kept per worktree while the app runs, so closing the review to
 *  look at something doesn't lose a half-written review. */
const drafts = new Map<string, ReviewComment[]>();

export function draftsFor(worktreeId: string): ReviewComment[] {
  return drafts.get(worktreeId) ?? [];
}

export function saveDrafts(worktreeId: string, comments: ReviewComment[]) {
  if (comments.length) drafts.set(worktreeId, comments);
  else drafts.delete(worktreeId);
}

/** Put comments back on their lines in a fresh diff: where their quoted
 *  text still is at the same number, else the nearest line with that text
 *  on the same side. Ones whose line is gone come back in `unplaced`, still
 *  part of the review (their quote says where they were). */
export function anchorComments(comments: ReviewComment[], files: DiffFile[]): { comments: ReviewComment[]; unplaced: Set<string> } {
  const unplaced = new Set<string>();
  const byPath = new Map(files.map((f) => [f.path, f]));
  const out = comments.map((c) => {
    const file = byPath.get(c.path);
    if (!file) {
      unplaced.add(c.id);
      return c;
    }
    if (c.line === null) return c;
    const lines = file.hunks.flatMap((h) => h.lines).filter((l) => (c.side === "new" ? l.new !== null : l.old !== null));
    const at = (l: DiffLine) => (c.side === "new" ? l.new! : l.old!);
    if (lines.some((l) => at(l) === c.line && l.text === c.quote)) return c;
    const same = lines.filter((l) => l.text === c.quote);
    if (!same.length) {
      unplaced.add(c.id);
      return c;
    }
    const best = same.reduce((a, b) => (Math.abs(at(b) - c.line!) < Math.abs(at(a) - c.line!) ? b : a));
    return { ...c, line: at(best) };
  });
  return { comments: out, unplaced };
}

/** The review, in the words the agent gets. */
export function reviewPrompt(comments: ReviewComment[], summary: string): string {
  const parts = ["I reviewed the changes in this worktree. Address each comment below, then give me a short summary of what you changed."];
  if (summary.trim()) parts.push(summary.trim());
  for (const c of comments) {
    const where = c.line === null ? c.path : `${c.path}:${c.line}${c.side === "old" ? " (removed line)" : ""}`;
    const quote = c.quote.trim() ? `\n  > ${c.quote.trim().slice(0, 200)}` : "";
    parts.push(`${where}${quote}\n  ${c.text.trim().replace(/\n/g, "\n  ")}`);
  }
  return parts.join("\n\n");
}
