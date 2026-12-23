// Marks on messages in the Read view (S120): ✓ 👍 ❤️ 👀 ❓, each a chip
// under the message once set, set or cleared from its hover toolbar. They're
// your own notes on this device, by thread and entry, and never go to the
// agent. Free of the app, so the store's tests run under plain Node.

import { onOtherWindow } from "./ownStorage.ts";

export const MARKS = ["✓", "👍", "❤️", "👀", "❓"] as const;
export type Mark = (typeof MARKS)[number];

/** What each mark says, for its button's title. */
export const MARK_TITLE: Record<Mark, string> = {
  "✓": "Done",
  "👍": "Good",
  "❤️": "Love it",
  "👀": "Looking at it",
  "❓": "A question: also puts the thread in Follow up",
};

const KEY = "observatory.marks";
type Saved = Record<string, Record<string, Mark[]>>;
const listeners = new Set<() => void>();
let version = 0;
let all: Saved = load();

function load(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

// Set in another window (a thread's own): take it up.
onOtherWindow(KEY, () => {
  all = load();
  version++;
  listeners.forEach((l) => l());
});

function write(next: Saved) {
  all = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Without storage, marks last until the app quits.
  }
  version++;
  listeners.forEach((l) => l());
}

export function onMarks(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export const marksVersion = () => version;

const NONE: Mark[] = [];

/** The marks on a thread's entry `n`, in the toolbar's order. */
export function marksOn(agent: string, n: number): Mark[] {
  return all[agent]?.[n] ?? NONE;
}

/** Set the mark on the entry, or clear it if it's there. True when it's on now. */
export function toggleMark(agent: string, n: number, mark: Mark): boolean {
  const had = marksOn(agent, n);
  const on = !had.includes(mark);
  const next = on ? MARKS.filter((m) => m === mark || had.includes(m)) : had.filter((m) => m !== mark);
  const thread = { ...all[agent] };
  if (next.length) thread[n] = next;
  else delete thread[n];
  const out = { ...all };
  if (Object.keys(thread).length) out[agent] = thread;
  else delete out[agent];
  write(out);
  return on;
}
