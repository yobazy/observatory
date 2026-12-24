// What you're typing to each agent in the Read view's reply box: kept when
// the reader remounts for a new session (/clear, resume), added to from
// outside it (a file sent from the Files list), and saved on this device so
// a restart or a crash doesn't lose it. Typing is written a moment after you
// stop (DEBOUNCE_MS) and again as the window goes; a draft emptied (sent,
// or cleared) is written at once, so a sent one can't come back. Free of
// the app, so its tests run under Node.
// The timing follows Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/drafts/native-chat-composer-draft-persistence.ts,
// src/renderer/src/components/native-chat/drafts/native-chat-composer-draft-journal.ts

import { textCache } from "./textCache.ts";

const KEY = "observatory.drafts";
const DEBOUNCE_MS = 250;
/** A draft left this long on a thread you never went back to is let go. */
const KEEP_MS = 30 * 24 * 3600_000;

/** `text` is the whole draft, as it's sent. `files` are the pictures and
 *  videos attached to it, as they're named at its end: the box shows them as
 *  thumbnails, not as their paths. */
type Saved = { text: string; at: number; files?: string[] };

let drafts: Map<string, Saved> | null = null;
/** Threads whose draft changed since the last write. Only those are written,
 *  over what storage holds, so another window's drafts are left alone. */
const dirty = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<(agentId: string) => void>();

const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

function stored(): Record<string, Saved> {
  try {
    const got: unknown = JSON.parse(storage()?.getItem(KEY) ?? "{}");
    return got && typeof got === "object" && !Array.isArray(got) ? (got as Record<string, Saved>) : {};
  } catch {
    return {};
  }
}

const saved = (text: string, files: string[], at = Date.now()): Saved => (files.length ? { text, at, files } : { text, at });

/** The drafts, read from this device the first time they're asked for. */
function all(): Map<string, Saved> {
  if (drafts) return drafts;
  drafts = new Map();
  adopt();
  // The window going (closed, reloaded, hidden on a phone) writes what's waiting.
  const w = globalThis as { addEventListener?: (type: string, fn: (e: { key?: string | null }) => void) => void; document?: Document };
  w.addEventListener?.("pagehide", saveDrafts);
  w.addEventListener?.("beforeunload", saveDrafts);
  w.document?.addEventListener("visibilitychange", () => w.document?.visibilityState === "hidden" && saveDrafts());
  // Another window wrote: take up its drafts, unless this one has its own change waiting.
  w.addEventListener?.("storage", (e) => e.key === KEY && adopt());
  return drafts;
}

/** What storage holds, over what's in memory, for the threads this window
 *  hasn't changed since its last write. A draft cleared elsewhere goes here
 *  too, so a sent draft doesn't come back from another window's memory. */
function adopt() {
  const mine = drafts!;
  const since = Date.now() - KEEP_MS;
  const got = stored();
  for (const id of [...mine.keys()]) if (!dirty.has(id) && !(id in got)) mine.delete(id);
  for (const [id, d] of Object.entries(got))
    if (!dirty.has(id) && typeof d?.text === "string" && d.text && typeof d.at === "number" && d.at > since)
      mine.set(id, saved(d.text, Array.isArray(d.files) ? d.files.filter((f) => typeof f === "string") : [], d.at));
}

/** Write the drafts that changed now, not in a moment: before the app
 *  relaunches, and as the window goes. */
export function saveDrafts() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  const s = storage();
  if (!s || !dirty.size) return;
  const out = stored();
  // A draft past its time goes from storage too, not only from what's loaded.
  const since = Date.now() - KEEP_MS;
  for (const [id, d] of Object.entries(out)) if (!(typeof d?.at === "number" && d.at > since)) delete out[id];
  for (const id of dirty) {
    const d = all().get(id);
    if (d) out[id] = d;
    else delete out[id];
  }
  try {
    if (Object.keys(out).length) s.setItem(KEY, JSON.stringify(out));
    else s.removeItem(KEY);
    dirty.clear();
  } catch {
    // Storage full or refused: the drafts stay in memory, and the next write tries again.
  }
}

export function draftFor(agentId: string): string {
  return all().get(agentId)?.text ?? "";
}

/** What's attached to `agentId`'s draft, as the draft names each. */
export function filesFor(agentId: string): string[] {
  return all().get(agentId)?.files ?? [];
}

/** A draft whole: your words, then what's attached. */
export function joinDraft(words: string, files: string[]): string {
  return [words, ...files].filter(Boolean).join(" ");
}

/** `text` apart again: your words, and those of `files` it still names,
 *  wherever in it they've ended up (a line added after them, say). */
export function splitDraft(text: string, files: string[]): { words: string; files: string[] } {
  const still = files.filter((f) => withoutToken(text, f) !== text);
  if (!still.length) return { words: text, files: still };
  const tail = still.join(" ");
  if (text === tail) return { words: "", files: still };
  // The one space joinDraft put there, so a space you typed stays.
  if (text.endsWith(` ${tail}`)) return { words: text.slice(0, -tail.length - 1), files: still };
  return { words: still.reduce(withoutToken, text).trim(), files: still };
}

/** The reply box's own edits: nobody else needs telling. `files` are what's
 *  attached; unsaid, what was attached and is still named stays so. */
export function keepDraft(agentId: string, whole: string, files = filesFor(agentId)) {
  const had = all().get(agentId);
  const parts = splitDraft(whole, files);
  const text = joinDraft(parts.words, parts.files);
  if (text === (had?.text ?? "") && parts.files.join(" ") === (had?.files ?? []).join(" ")) return;
  dirty.add(agentId);
  if (text) {
    all().set(agentId, saved(text, parts.files));
    timer ??= setTimeout(saveDrafts, DEBOUNCE_MS);
  } else {
    all().delete(agentId);
    saveDrafts();
  }
}

/** Add `text` to `agentId`'s draft from outside the box, which picks it up. */
export function addToDraft(agentId: string, text: string) {
  keepDraft(agentId, withPath(draftFor(agentId), text));
  listeners.forEach((l) => l(agentId));
}

/** Add `text` to `agentId`'s draft as a paragraph of its own. */
export function addParagraph(agentId: string, text: string) {
  keepDraft(agentId, withParagraph(draftFor(agentId), text));
  listeners.forEach((l) => l(agentId));
}
/** `draft` with `text` at its end, or in the place of the paragraph that
 *  opens the same way: a form's answers put in again after a change. */
export function withParagraph(draft: string, text: string): string {
  if (!draft.trim()) return text;
  const paras = draft.trimEnd().split(/\n{2,}/);
  const at = paras.findIndex((p) => p.split("\n")[0] === text.split("\n")[0]);
  if (at < 0) return [...paras, text].join("\n\n");
  return paras.map((p, i) => (i === at ? text : p)).join("\n\n");
}

/** Put files in `agentId`'s draft from outside the box (a drop, the Files
 *  list, a phone's photo): pictures and videos attached, the rest as paths
 *  in its words. One your words name already is left as it is. */
export function attachToDraft(agentId: string, paths: string[]) {
  for (const path of paths) {
    const token = shellQuote(path);
    const text = draftFor(agentId);
    if (!isMedia(path)) keepDraft(agentId, joinDraft(withPath(splitDraft(text, filesFor(agentId)).words, token), filesFor(agentId)));
    else if (withoutToken(text, token) === text) keepDraft(agentId, joinDraft(text, [token]), [...filesFor(agentId), token]);
  }
  listeners.forEach((l) => l(agentId));
}

/** Every unsent draft, by agent: what a relaunch saves (checkpoint.ts). */
export function allDrafts(): Record<string, string> {
  return Object.fromEntries([...all()].map(([id, d]) => [id, d.text]));
}

/** Put a saved draft back after a relaunch; a box already showing it takes it up. */
export function restoreDraft(agentId: string, text: string) {
  keepDraft(agentId, text);
  listeners.forEach((l) => l(agentId));
}

/** Called with the agent whose draft changed from outside the box. */
export function onDraftAdded(fn: (agentId: string) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** `text` with `path` added at its end, a space between them; unchanged when
 *  the path is in it already. */
export function withPath(text: string, path: string): string {
  if (!text.trim()) return path;
  const esc = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`(^|\\s)${esc}(?=\\s|$)`).test(text)) return text;
  return /\s$/.test(text) ? `${text}${path}` : `${text} ${path}`;
}

export type FileTarget = "draft" | "queue" | "terminal" | "nowhere";

/** Where a file sent to an agent goes. The reply box, when the Read view is
 *  up; else the last queued prompt, when one waits; else the agent's own
 *  prompt line in its terminal. An agent asleep gets it in the reply box,
 *  since typing into its terminal would mean waking it, and so does one
 *  waiting on you: its terminal is showing a question or a menu, which a
 *  paste could answer. Without a log to read there's no reply box, so
 *  neither gets it: "nowhere", and the sender says why. */
export function fileTarget(on: {
  reading: boolean;
  queued: number;
  alive: boolean;
  waiting: boolean;
  canRead: boolean;
}): FileTarget {
  if (on.reading) return "draft";
  if (on.queued > 0) return "queue";
  if (on.alive && !on.waiting) return "terminal";
  return on.canRead ? "draft" : "nowhere";
}

/** A path as a shell reads it: bare when safe, else single-quoted. How a
 *  drop, the Files list and the phone's attachments put a file in a draft. */
export function shellQuote(p: string): string {
  return /^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`;
}

/** A file a draft names: its path, and the text that names it there (the
 *  path, or the path single-quoted for a shell, as a drop or the Files list
 *  puts it in). */
export interface Named {
  path: string;
  token: string;
}

const NAMED = /(?:^|(?<=\s))(?:'((?:[^']|'\\'')*)'|(\/[^\s'"`]+))(?=\s|$)/g;
const PICTURE = /\.(?:png|jpe?g|gif|webp|svg|avif|bmp)$/i;
export const VIDEO = /\.(?:mp4|m4v|mov|webm)$/i;

/** A picture or a video, by its name. */
export const isMedia = (path: string) => PICTURE.test(path) || VIDEO.test(path);

/** The pictures `text` names by absolute path, each once, in order: what
 *  the reply box shows as attached, and a sent message shows under it.
 *  With `kind`, the files of that kind instead (VIDEO). The pictures are
 *  read once per text (textCache), so leave what comes back as it is. */
export function picturesIn(text: string, kind = PICTURE): Named[] {
  return kind === PICTURE ? picturesOf(text) : named(text, kind);
}

const picturesOf = textCache((text) => named(text, PICTURE));

function named(text: string, kind: RegExp): Named[] {
  const seen = new Set<string>();
  const out: Named[] = [];
  for (const m of text.matchAll(NAMED)) {
    const path = m[1] !== undefined ? m[1].replace(/'\\''/g, "'") : m[2];
    if (!path.startsWith("/") || !kind.test(path) || seen.has(path)) continue;
    seen.add(path);
    out.push({ path, token: m[0] });
  }
  return out;
}

/** `text` without `token`, and the space it leaves; the rest untouched. */
export function withoutToken(text: string, token: string): string {
  const esc = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // One space between what was either side of it, none at either end.
  return text.replace(new RegExp(`(^|\\s)${esc}(?:( )|(?=\\s|$))`), (_, before: string, after?: string) =>
    after || before !== " " ? before : "",
  );
}
