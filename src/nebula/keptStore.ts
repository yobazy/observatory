// Passages you kept from a thread's replies, with your reminders, saved on
// this device by thread. By thread and not by session, so one kept before a
// /clear is still there to find and remove, and a thread that's gone takes
// its passages with it (pruneKept). Every change is made over what storage
// holds, so two windows on a thread don't undo each other's. Free of the
// app, so its tests run under Node.
import { onOtherWindow } from "./ownStorage.ts";

export interface Kept {
  entry: number;
  sourceAt: number;
  fingerprint: number;
  text: string;
  saved: number;
  note: string;
}

type Book = Record<string, Kept[]>;

const KEY = "observatory.kept";
/** Before, each session had a record of its own: this, then `agent:session`. */
const OLD = `${KEY}.`;
const NONE: Kept[] = [];

const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

const parsed = (key: string): unknown => {
  try {
    return JSON.parse(storage()?.getItem(key) ?? "null");
  } catch {
    return null;
  }
};

const passages = (raw: unknown): Kept[] =>
  Array.isArray(raw)
    ? raw.filter((c) => c && typeof c.text === "string" && typeof c.note === "string" && Number.isInteger(c.entry) && Number.isFinite(c.saved) && Number.isFinite(c.sourceAt))
    : [];

function stored(): Book {
  const got = parsed(KEY);
  if (!got || typeof got !== "object" || Array.isArray(got)) return {};
  return Object.fromEntries(Object.entries(got).map(([id, list]) => [id, passages(list)] as const).filter(([, list]) => list.length));
}

function write(book: Book): boolean {
  const s = storage();
  if (!s) return false;
  try {
    if (Object.keys(book).length) s.setItem(KEY, JSON.stringify(book));
    else s.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

/** The same passage of the same reply, whichever window kept it. */
const same = (a: Kept, b: Kept) => a.entry === b.entry && a.sourceAt === b.sourceAt && a.fingerprint === b.fingerprint && a.text === b.text;

let book: Book | null = null;
/** Changes storage refused: made again over what it holds, until they're in. */
const waiting: ((b: Book) => Book)[] = [];
const listeners = new Set<() => void>();
let moved = false;

/** Take in the records kept by session. Only the main window can list what
 *  storage holds (ownStorage.ts), and it's there before any other. */
function takeOld() {
  const s = storage();
  if (moved || !s || typeof s.key !== "function") return;
  moved = true;
  const keys = Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k): k is string => !!k?.startsWith(OLD));
  if (!keys.length) return;
  const out = stored();
  for (const k of keys) {
    const id = k.slice(OLD.length).split(":")[0];
    const had = out[id] ?? NONE;
    const list = [...had, ...passages(parsed(k)).filter((c) => !had.some((h) => same(h, c)))];
    if (list.length) out[id] = list.sort((a, b) => b.saved - a.saved);
  }
  if (write(out)) keys.forEach((k) => s.removeItem(k));
}

export const keptBook = (): Book => all();

function all(): Book {
  if (book) return book;
  takeOld();
  book = waiting.reduce((b, op) => op(b), stored());
  return book;
}

/** Make `op` over what storage holds now. False when it couldn't be saved:
 *  it shows in this window, and the next change tries it again. */
function change(op: (b: Book) => Book): boolean {
  takeOld();
  waiting.push(op);
  book = null;
  const ok = write(all());
  if (ok) waiting.length = 0;
  listeners.forEach((l) => l());
  return ok;
}

const inThread = (agentId: string, fn: (list: Kept[]) => Kept[]) =>
  change((b) => {
    const { [agentId]: had, ...rest } = b;
    const list = fn(had ?? NONE);
    return list.length ? { ...rest, [agentId]: list } : rest;
  });

// Kept, noted or removed in another window.
onOtherWindow(KEY, () => {
  book = null;
  listeners.forEach((l) => l());
});

export function onKept(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** What's kept from `agentId`'s replies, the latest first. */
export const keptFor = (agentId: string): Kept[] => all()[agentId] ?? NONE;

/** Keep `clip`; one kept already comes to the front with its reminder. */
export const keepPassage = (agentId: string, clip: Kept) =>
  inThread(agentId, (list) => [list.find((c) => same(c, clip)) ?? clip, ...list.filter((c) => !same(c, clip))]);

export const notePassage = (agentId: string, clip: Kept, note: string) =>
  inThread(agentId, (list) => list.map((c) => (same(c, clip) ? { ...c, note } : c)));

export const removePassage = (agentId: string, clip: Kept) => inThread(agentId, (list) => list.filter((c) => !same(c, clip)));

/** Let go of what's kept for threads that aren't in `agents`. Only once
 *  every machine's threads are in (landed.ts). */
export function pruneKept(agents: Record<string, unknown>) {
  const gone = Object.keys(all()).filter((id) => !(id in agents));
  if (gone.length) change((b) => Object.fromEntries(Object.entries(b).filter(([id]) => !gone.includes(id))));
}
