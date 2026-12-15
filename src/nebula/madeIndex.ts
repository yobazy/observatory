// The Made index (S121): the pictures, PDFs, HTML mockups and Markdown docs
// threads made, so ⌘K finds them. A file gets in when a reply names it (its
// path in the text, a code span or a Markdown link) or when the preview
// opens it for a thread. One item per file, newest first, each with the
// thread that last showed it; kept app-side (madeStore.ts). Pure, so the
// tests run under plain Node.
import { fileKey } from "./readerFiles.ts";

export type MadeKind = "picture" | "pdf" | "mockup" | "doc";

export interface MadeItem {
  /** Absolute: the same file named two ways is one item. */
  path: string;
  kind: MadeKind;
  /** The thread (agent id) that last named or opened it. */
  thread: string;
  /** When, in ms. */
  at: number;
}

/** What a reply needs to be read for files: transcript.ts's Entry. */
export interface MadeEntry {
  kind: string;
  text: string;
  /** Unix seconds. */
  at: number;
}

/** Items kept; the oldest go past it. */
export const MADE_CAP = 500;

const KINDS: [RegExp, MadeKind][] = [
  [/\.(?:png|jpe?g|gif|webp|svg|avif)$/i, "picture"],
  [/\.pdf$/i, "pdf"],
  [/\.html?$/i, "mockup"],
  [/\.(?:md|markdown)$/i, "doc"],
];

/** What `path` is, or null for a file the index doesn't keep. */
export function madeKind(path: string): MadeKind | null {
  return KINDS.find(([re]) => re.test(path))?.[1] ?? null;
}

/** How a result row says it: "Picture", "PDF", "Mockup", "Doc". */
export const MADE_WORD: Record<MadeKind, string> = { picture: "Picture", pdf: "PDF", mockup: "Mockup", doc: "Doc" };

const EXT = "png|jpe?g|gif|webp|svg|avif|pdf|html?|md|markdown";
/** An absolute path in prose: after a space, quote or bracket (not "x/" or a
 *  URL's "//"), up to its extension, before a space, punctuation or a line. */
const ABSOLUTE = new RegExp(`(?:^|[\\s\`("'[<])(\\/[^\\s\`()"'[\\]<>]*?\\.(?:${EXT}))(?=$|[\\s\`)"'\\]<>,;:!?#]|\\.(?:$|\\s))`, "gim");
const CODE_SPAN = /`([^`\n]+)`/g;
const MD_LINK = /\]\(<?([^)\s>]+)>?\)/g;

/** A code span's or link's text as a path: a line (":12", "#L3") taken off,
 *  "file://" undone. Null for a URL, a bare word or a home path. */
function asPath(raw: string): string | null {
  let p = raw.trim().replace(/^file:\/\//i, "");
  if (/^[a-z][a-z0-9+.-]*:/i.test(p) || p.startsWith("~") || p.startsWith("#")) return null;
  p = p.replace(/#L\d+.*$/i, "").replace(/(?::\d+){1,2}$/, "");
  // A relative one says it's a path with a folder: "docs/a.md", "./a.md".
  return p.startsWith("/") || p.includes("/") ? p : null;
}

/** The files `text` names that the index keeps, each once, absolute (a
 *  relative one against the thread's folder `root`), in order. */
export function filesIn(text: string, root = ""): string[] {
  const out = new Set<string>();
  const put = (p: string | null) => {
    if (!p || !madeKind(p)) return;
    if (!p.startsWith("/") && !root) return;
    out.add(fileKey(p, root));
  };
  // In the order the text says them: every match, sorted by where it is.
  const found: [number, string | null][] = [];
  for (const m of text.matchAll(ABSOLUTE)) found.push([m.index + m[0].indexOf(m[1]), m[1]]);
  for (const m of text.matchAll(CODE_SPAN)) found.push([m.index, asPath(m[1])]);
  for (const m of text.matchAll(MD_LINK)) found.push([m.index, asPath(m[1])]);
  found.sort((a, b) => a[0] - b[0]).forEach(([, p]) => put(p));
  return [...out];
}

/** `index` with `paths` put in as shown by `thread` at `at` (ms). A file
 *  already in moves to its place by the newer time, with the newer thread;
 *  an older mention changes nothing. Newest first, at most `cap`. The same
 *  array comes back when nothing changed. */
export function addPaths(index: MadeItem[], thread: string, paths: string[], at: number, cap = MADE_CAP): MadeItem[] {
  return addSeen(
    index,
    paths.map((path) => ({ path, thread, at })),
    cap,
  );
}

/** `index` with the files `entries` (a thread's replies) name, each at its
 *  reply's time. Your own messages don't count: the pictures you attach
 *  aren't something the thread made. */
export function addFrom(index: MadeItem[], thread: string, entries: MadeEntry[], root = "", cap = MADE_CAP): MadeItem[] {
  const seen: Seen[] = [];
  for (const e of entries) {
    if (e.kind !== "claude") continue;
    for (const path of filesIn(e.text, root)) seen.push({ path, thread, at: e.at * 1000 });
  }
  return addSeen(index, seen, cap);
}

/** A file `thread` showed at `at` (ms). */
export interface Seen {
  path: string;
  thread: string;
  at: number;
}

/** `index` with each of `seen` put in, as addPaths puts one thread's in. */
export function addSeen(index: MadeItem[], seen: Seen[], cap = MADE_CAP): MadeItem[] {
  const byPath = new Map(index.map((i) => [i.path, i]));
  let changed = false;
  for (const s of seen) {
    const kind = madeKind(s.path);
    if (!kind || !s.path.startsWith("/")) continue;
    const had = byPath.get(s.path);
    if (had && had.at >= s.at) continue;
    byPath.set(s.path, { path: s.path, kind, thread: s.thread, at: s.at });
    changed = true;
  }
  if (!changed && index.length <= cap) return index;
  // A stable sort: a tie keeps the order it had.
  return [...byPath.values()].sort((a, b) => b.at - a.at).slice(0, cap);
}

/** The newest `n` of `thread`'s items, of `kinds` (pictures by default):
 *  what a thread's row shows as thumbnails. */
export function latestFor(index: MadeItem[], thread: string, n = 3, kinds: MadeKind[] = ["picture"]): MadeItem[] {
  return index.filter((i) => i.thread === thread && kinds.includes(i.kind)).slice(0, n);
}

/** A stored index read back: anything malformed left out, the kinds worked
 *  out again, newest first, at most `cap`. */
export function readIndex(raw: unknown, cap = MADE_CAP): MadeItem[] {
  if (!Array.isArray(raw)) return [];
  const ok = raw.filter(
    (i): i is Seen =>
      !!i && typeof i.path === "string" && i.path.startsWith("/") && typeof i.thread === "string" && typeof i.at === "number" && Number.isFinite(i.at),
  );
  return addSeen([], ok, cap);
}

/** What's kept of an item: the kind is worked out from the path again. */
export const toStored = (index: MadeItem[]) => index.map(({ path, thread, at }) => ({ path, thread, at }));
