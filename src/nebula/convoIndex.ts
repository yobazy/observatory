// The conversation index (convo_index.rs), on each machine that keeps one:
// whether it does and how far it is, turning it on and off, and one search
// over all of them. It's off until you say so, in the offer (ConvoIndex.tsx)
// or in Settings › Privacy. This Mac without one still searches, by reading
// its logs; another machine is only asked once it has its index.
import { useEffect, useSyncExternalStore } from "react";
import { isPreview } from "./client";
import { mergeFound, type ConvoFound, type IndexStatus, type ScopeArgs } from "./convoSearch";
import { invokeOn } from "./hubs";
import { getState, useAppState, type State } from "./store";
import { savePrefs } from "./theme";

const LIMIT = 60;
/** How often an index being built is asked how far it is. */
const POLL_MS = 1_000;
/** Another machine that hasn't answered a search by now is left out of it. */
const REMOTE_MS = 5_000;

/** By machine ("" is this one): null when it couldn't say (it's away, or its
 *  Observatory is older than the index). */
export type Indexes = Record<string, IndexStatus | null>;
let indexes: Indexes = {};
const listeners = new Set<() => void>();

function put(machine: string | null, s: IndexStatus | null) {
  const key = machine ?? "";
  if (key in indexes && JSON.stringify(indexes[key]) === JSON.stringify(s)) return;
  indexes = { ...indexes, [key]: s };
  listeners.forEach((l) => l());
}

/** This machine, then each other one connected now. */
function machinesOf(s: Pick<State, "hubs">): (string | null)[] {
  return [null, ...Object.keys(s.hubs).filter((m) => s.hubs[m].state === "connected")];
}

/** Counts the times each machine's index was turned on or off: a status asked
 *  for before one is out of date when it lands. */
const turns: Record<string, number> = {};

const demo = () => import("./convoDemo");

/** Ask every machine, and keep asking while one is being built. */
async function refresh(): Promise<void> {
  const machines = machinesOf(getState());
  // A machine that went away isn't listed as it last was.
  for (const key of Object.keys(indexes)) if (!machines.includes(key || null)) put(key, null);
  await Promise.all(
    machines.map(async (m) => {
      const turn = turns[m ?? ""];
      const s = isPreview() ? (await demo()).demoIndex(m) : await invokeOn<IndexStatus>(m, "conversation_index_status").catch(() => null);
      if (turns[m ?? ""] === turn) put(m, s);
    }),
  );
}

let timer = 0;
let watchers = 0;
function poll() {
  clearTimeout(timer);
  void refresh().then(() => {
    clearTimeout(timer);
    if (watchers && Object.values(indexes).some((s) => s?.building && !s.error)) timer = window.setTimeout(poll, POLL_MS);
  });
}

/** Each machine's index, kept current while something shows it (`on`). */
export function useIndexes(on = true): Indexes {
  const { hubs } = useAppState();
  const connected = machinesOf({ hubs }).join("\n");
  useEffect(() => {
    if (!on) return;
    watchers++;
    poll();
    return () => {
      watchers--;
    };
  }, [connected, on]);
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => indexes,
  );
}

/** Keep the index on `machine`, or stop and delete it. */
export async function setIndex(machine: string | null, on: boolean): Promise<void> {
  const key = machine ?? "";
  turns[key] = (turns[key] ?? 0) + 1;
  put(machine, isPreview() ? (await demo()).demoIndex(machine, on) : await invokeOn<IndexStatus>(machine, "set_conversation_index", { on }));
  if (on) poll();
}

/** The offer's answer: yes indexes every machine that can. Either way it
 *  isn't asked again. Throws, with the offer left up, when none could start. */
export async function answerOffer(yes: boolean): Promise<void> {
  if (yes) {
    const can = Object.keys(indexes).filter((k) => indexes[k] && !indexes[k].on);
    const did = await Promise.allSettled(can.map((k) => setIndex(k || null, true)));
    const failed = did.filter((r) => r.status === "rejected");
    if (failed.length && failed.length === did.length) throw failed[0].reason;
  }
  await savePrefs({ ...getState().prefs, searchIndexAsked: true });
}

async function ask(machine: string | null, query: string, scope: ScopeArgs): Promise<ConvoFound> {
  if (isPreview()) return (await demo()).demoConvoSearch(getState(), query, scope, machine);
  return invokeOn<ConvoFound>(machine, "search_conversations", { query, scope, limit: LIMIT });
}

/** Where `query` was said, on this machine and each other one whose index is
 *  built. `indexedOnly` leaves this one out too until its own is. */
export async function searchConvos(query: string, scope: ScopeArgs, indexedOnly = false): Promise<ConvoFound> {
  if (!Object.keys(indexes).length) await refresh();
  const built = (m: string | null) => !!indexes[m ?? ""]?.on && !indexes[m ?? ""]?.building;
  const machines = machinesOf(getState()).filter((m) => built(m) || (m === null && !indexedOnly));
  const late = new Promise<never>((_, no) => setTimeout(() => no(new Error("No answer in time")), REMOTE_MS));
  late.catch(() => {});
  const parts = await Promise.all(
    machines.map(async (machine) => {
      if (machine === null) return { machine, found: await ask(null, query, scope) };
      // One machine's trouble doesn't lose what the others found.
      const found = await Promise.race([ask(machine, query, scope), late]).catch(() => null);
      return found && { machine, found };
    }),
  );
  return mergeFound(parts.filter((p) => p !== null), LIMIT);
}
