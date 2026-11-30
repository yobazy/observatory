// The plain parts of quick open, search and the file tree: bolding what
// matched, grouping search hits by file, the recently opened list, and the
// tree's rows. Kept free of the app so their tests run under plain Node.

export interface QuickMatch {
  path: string;
  /** The matched characters, by index. */
  hits: number[];
  recent: boolean;
}

export interface SearchHit {
  path: string;
  line: number;
  text: string;
  /** Where the matches are in `text`. */
  ranges: [number, number][];
}

export interface DirEntry {
  name: string;
  path: string;
  dir: boolean;
  ignored: boolean;
}

export type GitMark = "modified" | "added" | "deleted" | "renamed" | "untracked" | "conflict";

export interface Segment {
  text: string;
  hit: boolean;
}

/** `text` in runs, those at `hits` (character indices) marked. */
export function hitSegments(text: string, hits: number[]): Segment[] {
  const on = new Set(hits);
  const chars = [...text];
  const out: Segment[] = [];
  chars.forEach((c, i) => {
    const hit = on.has(i);
    const last = out[out.length - 1];
    if (last && last.hit === hit) last.text += c;
    else out.push({ text: c, hit });
  });
  return out;
}

/** `text` in runs, those inside `ranges` (UTF-16 offsets) marked. */
export function rangeSegments(text: string, ranges: [number, number][]): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    if (b <= at) continue;
    const start = Math.max(a, at);
    if (start > at) out.push({ text: text.slice(at, start), hit: false });
    out.push({ text: text.slice(start, b), hit: true });
    at = b;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

/** Search hits by file, in the order the files came. */
export function byFile(hits: SearchHit[]): { path: string; hits: SearchHit[] }[] {
  const groups = new Map<string, SearchHit[]>();
  for (const h of hits) {
    const list = groups.get(h.path);
    if (list) list.push(h);
    else groups.set(h.path, [h]);
  }
  return [...groups].map(([path, hits]) => ({ path, hits }));
}

/** How many recently opened files are remembered per checkout. */
export const RECENT_KEEP = 30;

/** `recent` with `path` opened just now: first, once. */
export function opened(recent: string[], path: string): string[] {
  return [path, ...recent.filter((p) => p !== path)].slice(0, RECENT_KEEP);
}

/** A file's name and the folder it's in, for a two-part row. */
export function splitPath(path: string): { name: string; dir: string } {
  const at = path.lastIndexOf("/");
  return at < 0 ? { name: path, dir: "" } : { name: path.slice(at + 1), dir: path.slice(0, at) };
}

/** Which of these wins when a folder holds several: the one to colour it by. */
const WEIGHT: Record<GitMark, number> = { conflict: 6, deleted: 2, modified: 4, renamed: 3, added: 5, untracked: 1 };

/** Each folder's mark: the strongest of what's changed inside it. */
export function folderMarks(files: Record<string, GitMark>): Record<string, GitMark> {
  const out: Record<string, GitMark> = {};
  for (const [path, mark] of Object.entries(files)) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join("/");
      const had = out[dir];
      if (!had || WEIGHT[mark] > WEIGHT[had]) out[dir] = mark;
    }
  }
  return out;
}

export interface TreeRow {
  entry: DirEntry;
  depth: number;
  open: boolean;
}

/** The tree's rows, top to bottom: each open folder's children under it.
 *  `children` has what's been read of each folder ("" is the top). A filter
 *  keeps the files whose name has it, and the folders on the way to them,
 *  among what's been read. */
export function treeRows(
  children: Record<string, DirEntry[]>,
  open: Set<string>,
  filter = "",
): TreeRow[] {
  const q = filter.trim().toLowerCase();
  const rows: TreeRow[] = [];
  const keep = (e: DirEntry): boolean =>
    !q || (e.dir ? (children[e.path] ?? []).some(keep) : e.name.toLowerCase().includes(q));
  const walk = (dir: string, depth: number) => {
    for (const entry of children[dir] ?? []) {
      if (!keep(entry)) continue;
      // A filter opens the folders that hold a match.
      const isOpen = entry.dir && (open.has(entry.path) || (!!q && !!children[entry.path]));
      rows.push({ entry, depth, open: isOpen });
      if (isOpen) walk(entry.path, depth + 1);
    }
  };
  walk("", 0);
  return rows;
}

/** The rows a scrolled list draws: those in view and a few either side. */
export function windowOf(count: number, rowH: number, scrollTop: number, height: number, extra = 8) {
  const first = Math.max(0, Math.floor(scrollTop / rowH) - extra);
  const last = Math.min(count, Math.ceil((scrollTop + height) / rowH) + extra);
  return { first, last };
}

/** The tree's rows while filtering by name: every file in `paths` whose
 *  name has `filter`, under the folders that lead to it, all open. */
export function filteredRows(paths: string[], filter: string, limit = 400): TreeRow[] {
  const q = filter.trim().toLowerCase();
  const matched = paths.filter((p) => splitPath(p).name.toLowerCase().includes(q)).slice(0, limit);
  const children: Record<string, DirEntry[]> = {};
  const seen = new Set<string>();
  const add = (parent: string, entry: DirEntry) => {
    if (seen.has(entry.path)) return;
    seen.add(entry.path);
    (children[parent] ??= []).push(entry);
  };
  for (const p of matched) {
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i++) {
      const path = parts.slice(0, i).join("/");
      add(parts.slice(0, i - 1).join("/"), { name: parts[i - 1], path, dir: true, ignored: false });
    }
    add(parts.slice(0, -1).join("/"), { name: parts[parts.length - 1], path: p, dir: false, ignored: false });
  }
  for (const list of Object.values(children))
    list.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  return treeRows(children, new Set(Object.keys(children)));
}
