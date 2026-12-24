// Sends what heldAsks.ts kept, once the assistant can be asked again: one at
// a time, each marked as going before it does, so a restart midway asks you
// rather than sending it twice.
import { useEffect, useSyncExternalStore } from "react";
import { assistantNow } from "./assistantHere";
import { heldText, heldState, MOST_HELD, nextHeld, readHeld, type Held } from "./heldAsks";
import { readLog } from "./leadCalls";
import { tellPet } from "./petHeard";
import { enqueue } from "./queue";
import { getState, useAppState } from "./store";

const KEY = "observatory.cornerPet.held";
/** This window, this run. */
const ME = Math.random().toString(36).slice(2);
/** Its machine has only just come back: its threads are still arriving. */
const SETTLE_MS = 1_500;

const listeners = new Set<() => void>();
let raw: string | null = null;
let list: Held[] = [];

/** As kept now: another tab may have sent or taken one back. */
function heldNow(): Held[] {
  let now = raw;
  try {
    now = localStorage.getItem(KEY);
  } catch {
    // Kept while the app runs.
  }
  if (now !== raw) {
    raw = now;
    list = readHeld(raw);
  }
  return list;
}

function change(fn: (list: Held[]) => Held[]) {
  const next = fn(heldNow());
  raw = JSON.stringify(next);
  list = next;
  try {
    localStorage.setItem(KEY, raw);
  } catch {
    // As above.
  }
  listeners.forEach((l) => l());
}

const watch = (fn: () => void) => {
  const other = (e: StorageEvent) => e.key === KEY && fn();
  listeners.add(fn);
  window.addEventListener("storage", other);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", other);
  };
};

/** Keep `text` for when the assistant can be asked. False when enough wait. */
export function holdAsk(text: string): boolean {
  if (heldNow().length >= MOST_HELD) return false;
  change((l) => [...l, { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text, at: Date.now() }]);
  return true;
}

/** Take one back, unless it's on its way. */
export function takeBackHeld(id: string): Held | null {
  const h = heldNow().find((x) => x.id === id);
  if (!h || stateOf(h) === "going") return null;
  change((l) => l.filter((x) => x.id !== id));
  return h;
}

export const stateOf = (h: Held) => heldState(h, ME, Date.now());

let sending = false;

/** Send `h` to the assistant; false when it didn't go. */
async function send(h: Held): Promise<boolean> {
  const to = assistantNow();
  if (!to || !heldNow().some((x) => x.id === h.id)) return false;
  change((l) => l.map((x) => (x.id === h.id ? { ...x, failed: undefined, going: { by: ME, at: Date.now() } } : x)));
  try {
    // Its place in the log, for finding the answer; a slow read isn't waited on.
    const log = await Promise.race([readLog(to.agent).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 1_500))]);
    const at = Date.now();
    await enqueue(to.agent, heldText(h, at), { stay: true });
    change((l) => l.filter((x) => x.id !== h.id));
    tellPet({ agentId: to.agent.id, machine: getState().machineOf[to.agent.id] ?? null, text: h.text, at, after: log?.entries[log.entries.length - 1]?.n ?? -1 });
    return true;
  } catch (e) {
    change((l) => l.map((x) => (x.id === h.id ? { ...x, going: undefined, failed: e instanceof Error ? e.message : String(e) } : x)));
    return false;
  }
}

/** One you send yourself: it failed, is old, or may have gone. */
export async function sendHeld(id: string) {
  const h = heldNow().find((x) => x.id === id);
  if (!h || sending || stateOf(h) === "going") return;
  sending = true;
  await send(h).finally(() => (sending = false));
}

async function sendAll() {
  if (sending) return;
  sending = true;
  try {
    for (let h = nextHeld(heldNow(), ME, Date.now()); h; h = nextHeld(heldNow(), ME, Date.now())) if (!(await send(h))) return;
  } finally {
    sending = false;
  }
}

/** What waits, sent as soon as it can be. Mounted once, with the pet. */
export function useHeldAsks(): Held[] {
  const held = useSyncExternalStore(watch, heldNow);
  const state = useAppState();
  const to = assistantNow(state)?.agent.id;
  useEffect(() => {
    if (!to || !nextHeld(held, ME, Date.now())) return;
    const t = setTimeout(() => void sendAll(), SETTLE_MS);
    return () => clearTimeout(t);
  }, [to, held]);
  return held;
}
