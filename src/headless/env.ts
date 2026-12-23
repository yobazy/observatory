// What the lead rules find where a page would be, set before any of them is
// loaded (main.ts sees to that): a window nobody looks at, storage in
// a file, and the line to the serve that started this (lead_hand/host.rs):
// JSON text, a line each, as on its WebSocket: `{id, cmd, args}` out, answered
// by `{id, ok}` or `{id, err}`, and `{event, payload}` in.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import process from "node:process";

type Event = { event: string; id: number; payload: unknown };

// Standard output is the serve's: what's said for people goes to the journal.
console.log = console.info = console.debug = console.error;
// As in a page, one thing failing doesn't end the rest.
process.on("unhandledRejection", (e: unknown) => console.error("lead rules:", e));
process.on("uncaughtException", (e: unknown) => console.error("lead rules:", e));

// ---- the line to the serve ----

const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
const heard = new Map<string, Set<(e: Event) => void>>();
let asked = 0;

export function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const id = ++asked;
  process.stdout.write(`${JSON.stringify({ id, cmd, args })}\n`);
  return new Promise<T>((resolve, reject) => waiting.set(id, { resolve: resolve as (v: unknown) => void, reject }));
}
export function on(event: string, f: (e: Event) => void): () => void {
  const all = heard.get(event) ?? new Set();
  heard.set(event, all.add(f));
  return () => void all.delete(f);
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", (line: string) => {
  const got = JSON.parse(line) as { id?: number; ok?: unknown; err?: unknown; event?: string; payload?: unknown };
  if (got.event) return heard.get(got.event)?.forEach((f) => f({ event: got.event!, id: 0, payload: got.payload }));
  const w = waiting.get(got.id ?? 0);
  waiting.delete(got.id ?? 0);
  if (got.err !== undefined) w?.reject(got.err);
  else w?.resolve(got.ok);
});
// The serve is gone, and with it everything this could do.
lines.on("close", () => process.exit(0));

// ---- storage ----

const file: string = process.argv[2];
function kept(): Record<string, string> {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if ((e as { code?: string }).code !== "ENOENT") console.error(`lead rules: ${file} can't be read, starting afresh:`, e);
    return {};
  }
}
const store = new Map(Object.entries(kept()));
// Written before going on: what's about to be done may count on it.
let unsaved = false;
function save() {
  unsaved = true;
  writeFileSync(`${file}.tmp`, JSON.stringify(Object.fromEntries(store)), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  unsaved = false;
}
const localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (!unsaved && store.get(k) === String(v)) return;
    store.set(k, String(v));
    save();
  },
  removeItem: (k: string) => void (store.delete(k) && save()),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};

// ---- a window that isn't there ----

const none = () => {};
const el = () => ({
  style: { setProperty: none },
  dataset: {},
  classList: { add: none, remove: none, toggle: none },
  setAttribute: none,
  appendChild: none,
  addEventListener: none,
  removeEventListener: none,
  querySelector: () => null,
  querySelectorAll: () => [],
});
const page = {
  observatoryHand: true,
  window: globalThis,
  localStorage,
  addEventListener: none,
  removeEventListener: none,
  matchMedia: () => ({ matches: false, addEventListener: none, removeEventListener: none }),
  location: { search: "", href: "http://localhost/", hash: "" },
  document: { ...el(), documentElement: el(), body: el(), head: el(), createElement: el, hidden: false, hasFocus: () => false, visibilityState: "visible" },
  // The rules take a page without it for the browser preview, with made-up data.
  __TAURI_INTERNALS__: { metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } }, invoke: call, transformCallback: none },
};
for (const [k, value] of Object.entries(page)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
