// What a thread made or showed, to preview on the phone (S81): the files its
// replies name (the desktop's findPaths, shared), the files it wrote or
// edited, and the ones it opened with `nebula open`, newest first, once
// each; what kind each is (as preview.rs says); and what a comment on each
// kind is about, as the desktop's Comments make them (commentText.ts). Pure,
// so its tests run under Node.
import { findPaths } from "@shared/nebula/pathtext";
import { pickTarget, sanitizePick } from "@shared/nebula/pickPayload";
import type { CommentKind, Target } from "@shared/nebula/commentText";
import type { Agent, Worktree } from "@shared/nebula/types";

export type Kind = "html" | "markdown" | "image" | "video" | "pdf" | "csv" | "text";

/** A file's kind by its extension, as preview.rs's kind_of says it. */
export function kindOf(path: string): Kind {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "html" || ext === "htm") return "html";
  if (ext === "md" || ext === "markdown" || ext === "mdx") return "markdown";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "ico", "bmp"].includes(ext)) return "image";
  if (["mp4", "m4v", "mov", "webm"].includes(ext)) return "video";
  if (ext === "pdf") return "pdf";
  if (ext === "csv" || ext === "tsv") return "csv";
  return "text";
}

/** What the strip and a reply's chips offer: what an agent makes to be
 *  looked at, not its code (Files has that). */
export const previewable = (path: string) => kindOf(path) !== "text";

export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

const EDITS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

type E = { n: number; kind: string; text: string; at: number; steps?: { tool: string; target: string }[] };

export interface Mention {
  /** The entry it's in, and when (ms). */
  n: number;
  at: number;
  /** As written: absolute, `~/…` or relative to the checkout. */
  path: string;
}

/** The previewable files each reply names and each step wrote, in order. */
export function mentionsIn(entries: E[]): Mention[] {
  const out: Mention[] = [];
  for (const e of entries) {
    const at = e.at * 1000;
    if (e.kind === "claude")
      for (const f of findPaths(e.text)) {
        const path = f.text.replace(/:\d+(?::\d+)?$/, "");
        if (previewable(path)) out.push({ n: e.n, at, path });
      }
    if (e.kind === "steps")
      for (const s of e.steps ?? []) {
        const path = s.target.split("\n")[0].trim();
        if (EDITS.has(s.tool) && path && previewable(path)) out.push({ n: e.n, at, path });
      }
  }
  return out;
}

export interface Shown {
  path: string;
  /** When it was shown (ms). */
  at: number;
}

export interface ThreadFiles {
  /** Absolute paths, newest first, once each. */
  all: string[];
  /** Each reply's own, in the order it names them. */
  byEntry: Record<number, string[]>;
}

/** The thread's files from its mentions (`resolved` gives each as written
 *  its absolute path, or null when it isn't a file) and what it showed. */
export function threadFiles(mentions: Mention[], resolved: Record<string, string | null | undefined>, shown: Shown[] = []): ThreadFiles {
  const byEntry: Record<number, string[]> = {};
  const seen: { path: string; at: number }[] = [];
  for (const m of mentions) {
    const path = resolved[m.path];
    if (!path) continue;
    const list = (byEntry[m.n] ??= []);
    if (!list.includes(path)) list.push(path);
    seen.push({ path, at: m.at });
  }
  for (const s of shown) if (previewable(s.path)) seen.push(s);
  const newest = new Map<string, number>();
  for (const s of seen) newest.set(s.path, Math.max(newest.get(s.path) ?? 0, s.at));
  const all = [...newest.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([p]) => p);
  return { all, byEntry };
}

/** Who comments on `path` go to: the thread it came from while it's live,
 *  else the newest live thread whose checkout holds the file. */
export function recipientFor(path: string, agents: Record<string, Agent>, worktrees: Record<string, Worktree>, from?: string): Agent | null {
  const src = from ? agents[from] : undefined;
  if (src && !src.archived) return src;
  const inside = Object.values(agents).filter((a) => {
    const wt = worktrees[a.worktree_id];
    return !a.archived && wt && path.startsWith(wt.path.replace(/\/?$/, "/"));
  });
  return inside.sort((a, b) => b.status_changed_at - a.status_changed_at)[0] ?? null;
}

// ---- what a comment is on ----

/** The kind commentPrompt() words a file's comments for. */
export function commentKind(kind: Kind): CommentKind {
  if (kind === "image") return "picture";
  if (kind === "html") return "page";
  return "doc";
}

/** What a doc's block says, shortened as the desktop's textOf does. */
const short = (t: string) => {
  const s = t.replace(/\s+/g, " ").trim();
  return s.length > 80 ? `${s.slice(0, 77)}…` : s;
};

/** A spot on a picture, as fractions of its width and height. */
export const spotTarget = (x: number, y: number): Target => ({
  selector: "",
  tag: "img",
  text: "",
  at: { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) },
});

type DocBlock = { kind: string; level?: number; text: string };

const BLOCK_TAG: Record<string, string> = { para: "p", item: "li", quote: "blockquote", code: "pre", table: "table" };

/** A block of a Markdown doc: a heading, a paragraph, a list item… */
export const blockTarget = (b: DocBlock): Target => ({
  selector: "",
  tag: b.kind === "heading" ? `h${b.level ?? 2}` : (BLOCK_TAG[b.kind] ?? "p"),
  text: short(b.text),
});

/** A line of a text file. */
export const lineTarget = (n: number, text: string): Target => ({ selector: "", tag: `line ${n}`, text: short(text) });

/** A row of a CSV. */
export const rowTarget = (cells: string[]): Target => ({ selector: "", tag: "tr", text: short(cells.join(" · ")) });

/** An element a page's pick.js reported, everything it sent checked again
 *  (pickPayload.ts). Null for anything that isn't a pick. */
export function pageTarget(raw: unknown): Target | null {
  if (!raw || typeof raw !== "object" || (raw as { type?: unknown }).type !== "pick") return null;
  const r = raw as Record<string, unknown>;
  return { ...pickTarget(r), pick: sanitizePick(r) };
}

// ---- CSV ----

/** Rows of a CSV (or a TSV), quotes and doubled quotes read; at most `max`. */
export function parseCsv(text: string, tab = false, max = 2000): string[][] {
  const sep = tab ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length && rows.length < max; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if ((cell || row.length) && rows.length < max) rows.push([...row, cell]);
  return rows;
}
