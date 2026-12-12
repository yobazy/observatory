// The last reply of each lead you saw in its chat on this phone (S77), as
// the desktop keeps its own (seenInChat(), leadChat.ts): a lead calls on its
// chat row until you've opened its latest reply here. Kept in AsyncStorage.
import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Seen } from "@shared/nebula/leadChat";

const KEY = "observatory.leadSeen";
let seen: Record<string, Seen> = {};
let loaded = false;
const subs = new Set<() => void>();

async function load() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse((await AsyncStorage.getItem(KEY)) ?? "{}");
    if (raw && typeof raw === "object") seen = { ...raw, ...seen };
    subs.forEach((f) => f());
  } catch {
    // Without storage a lead calls again next launch.
  }
}

export const seenOf = (agentId: string): Seen | null => seen[agentId] ?? null;

/** You saw reply `n`, said at `at`: never goes backwards. */
export function markSeen(agentId: string, n: number, at: number) {
  const was = seen[agentId];
  if (was?.at !== undefined && was.at >= at) return;
  seen = { ...seen, [agentId]: { n, at } };
  subs.forEach((f) => f());
  void AsyncStorage.setItem(KEY, JSON.stringify(seen)).catch(() => {});
}

export function useSeen(): Record<string, Seen> {
  void load();
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => seen,
    () => seen,
  );
}
