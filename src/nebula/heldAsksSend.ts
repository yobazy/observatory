// Sends what heldAsks.ts kept, once the assistant can be asked again: one at
// a time, each marked as going before it does, so a restart midway asks you
// rather than sending it twice.
import { useEffect, useReducer, useSyncExternalStore } from "react";
import { assistantNow } from "./assistantHere";
import { cutOffIn, heldText, heldState, MOST_HELD, nextHeld, readHeld, type Held } from "./heldAsks";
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
/** Sent or taken back, whether or not that could be saved: never again here. */
const done = new Set<string>();

/** As kept now: another tab may have sent or taken one back. */
function heldNow(): Held[] {
  let now: string | null = null;
  try {
    now = localStorage.getItem(KEY);
  } catch {
    // Nothing can be kept, so nothing is.
  }
  if (now !== raw) {
    raw = now;
    list = readHeld(raw).filter((h) => !done.has(h.id));
  }
  return list;
}

/** The last save went through: without one nothing is sent by itself. */
let saves = true;
export const canSave = () => saves;

/** False when it couldn't be saved: then nothing has changed. */
function change(fn: (list: Held[]) => Held[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(fn(heldNow())));
    saves = true;
  } catch {
    saves = false;
  }
  listeners.forEach((l) => l());
  return saves;
}

function remove(id: string) {
  done.add(id);
  list = list.filter((x) => x.id !== id);
  change((l) => l.filter((x) => x.id !== id));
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

/** Keep `text` for when the assistant can be asked. False when enough wait,
 *  or it can't be saved. */
export function holdAsk(text: string): boolean {
  if (heldNow().length >= MOST_HELD) return false;
  return change((l) => [...l, { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text, at: Date.now() }]);
}

/** Take one back, unless it's on its way. */
export function takeBackHeld(id: string): Held | null {
  const h = heldNow().find((x) => x.id === id);
  if (!h || stateOf(h) === "going") return null;
  remove(id);
  return h;
}

export const stateOf = (h: Held) => heldState(h, ME, Date.now());

let sending = false;

/** Send `h` to the assistant; false when it didn't go. */
async function send(h: Held): Promise<boolean> {
  const to = assistantNow();
  if (!to || !heldNow().some((x) => x.id === h.id)) return false;
  // Not without a mark that it's going: it could go again after a restart.
  if (!change((l) => l.map((x) => (x.id === h.id ? { ...x, failed: undefined, going: { by: ME, at: Date.now() } } : x)))) return false;
  try {
    // Its place in the log, for finding the answer; a slow read isn't waited on.
    const log = await Promise.race([readLog(to.agent).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 1_500))]);
    const at = Date.now();
    await enqueue(to.agent, heldText(h), { stay: true });
    remove(h.id);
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
  // One another run began turns to "may have gone" by time alone; the ones
  // behind it go then.
  const [passed, pass] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const left = cutOffIn(held, ME, Date.now());
    if (left === null) return;
    const t = setTimeout(pass, left + 100);
    return () => clearTimeout(t);
  }, [held, passed]);
  useEffect(() => {
    if (!to || !nextHeld(held, ME, Date.now())) return;
    const t = setTimeout(() => void sendAll(), SETTLE_MS);
    return () => clearTimeout(t);
  }, [to, held, passed]);
  return held;
}
