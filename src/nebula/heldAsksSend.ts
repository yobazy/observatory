// Sends what waits for the assistant (heldAsks.ts) once it can be asked again,
// one at a time. Kept in memory only: saved, one could go twice, or be lost
// without a word, when a save fails or the app closes partway.
import { useEffect, useSyncExternalStore } from "react";
import { assistantNow } from "./assistantHere";
import { heldText, heldState, MOST_HELD, nextHeld, type Held } from "./heldAsks";
import { readLog } from "./leadCalls";
import { pressedSend } from "./ownWords";
import { tellPet } from "./petHeard";
import { enqueue } from "./queue";
import { getState, useAppState } from "./store";

/** Its machine has only just come back: its threads are still arriving. */
const SETTLE_MS = 1_500;

const listeners = new Set<() => void>();
let list: Held[] = [];
let made = 0;

function change(next: Held[]) {
  list = next;
  listeners.forEach((l) => l());
}

const watch = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** Keep `text` for when the assistant can be asked. False when enough wait. */
export function holdAsk(text: string, own = false): boolean {
  if (list.length >= MOST_HELD) return false;
  change([...list, { id: `held${++made}`, text, at: Date.now(), own }]);
  return true;
}

/** Take one back, unless it's on its way. */
export function takeBackHeld(id: string): Held | null {
  const h = list.find((x) => x.id === id);
  if (!h || h.going) return null;
  change(list.filter((x) => x.id !== id));
  return h;
}

export const stateOf = (h: Held) => heldState(h, Date.now());

let sending = false;

/** Send `h` to the assistant; false when it didn't go. */
async function send(h: Held): Promise<boolean> {
  const to = assistantNow();
  if (!to || !list.includes(h)) return false;
  const set = (over: Partial<Held>) => change(list.map((x) => (x.id === h.id ? { ...x, ...over } : x)));
  set({ going: true, failed: undefined });
  try {
    // Its place in the log, for finding the answer; a slow read isn't waited on.
    const log = await Promise.race([readLog(to.agent).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 1_500))]);
    const at = Date.now();
    if (h.own) pressedSend(to.agent.id, heldText(h), h.text, h.at);
    await enqueue(to.agent, heldText(h), { stay: true });
    change(list.filter((x) => x.id !== h.id));
    tellPet({ agentId: to.agent.id, machine: getState().machineOf[to.agent.id] ?? null, text: h.text, at, after: log?.entries[log.entries.length - 1]?.n ?? -1 });
    return true;
  } catch (e) {
    set({ going: false, failed: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

/** One you send yourself: it failed or is old. */
export async function sendHeld(id: string) {
  const h = list.find((x) => x.id === id);
  if (!h || sending) return;
  sending = true;
  await send(h).finally(() => (sending = false));
}

async function sendAll() {
  if (sending) return;
  sending = true;
  try {
    for (let h = nextHeld(list, Date.now()); h; h = nextHeld(list, Date.now())) if (!(await send(h))) return;
  } finally {
    sending = false;
  }
}

export const useHeldAsks = (): Held[] => useSyncExternalStore(watch, () => list);

/** Sends what waits as soon as it can be. Mounted once, with the app
 *  (useTellAssistant): the pet can be off, and Home left. */
export function useSendHeld() {
  const held = useHeldAsks();
  const to = assistantNow(useAppState())?.agent.id;
  useEffect(() => {
    if (!to || !nextHeld(held, Date.now())) return;
    const t = setTimeout(() => void sendAll(), SETTLE_MS);
    return () => clearTimeout(t);
  }, [to, held]);
}
