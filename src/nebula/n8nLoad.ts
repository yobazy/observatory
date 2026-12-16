// The n8n instance in the desktop app (S145): its entry from `n8n_instances`
// and each read of it as `observatory://n8n` sends it (src-tauri/src/n8n/),
// for the Pipelines page and Settings › n8n. The key goes to Rust once, in
// connectN8n, and never comes back. The browser preview has no instance.
// The web build (S148) shows the serving machine's: the same commands go
// over its socket, and its key goes there once, inside connectN8n.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isPreview } from "./client";
import type { N8nInstance, N8nSnapshot } from "./n8nTypes";

export const N8N_EVENT = "observatory://n8n";

export interface N8nState {
  /** null until the list is read. */
  instances: N8nInstance[] | null;
  snapshots: Record<string, N8nSnapshot>;
  /** Whether there's an n8n here to show: always in the Mac app; in the web
   *  build once the serve answers `n8n_instances` (an older one doesn't). */
  available: boolean;
}

let state: N8nState = { instances: null, snapshots: {}, available: false };
const subs = new Set<() => void>();

function set(next: Partial<N8nState>) {
  state = { ...state, ...next };
  subs.forEach((f) => f());
}

/** Hear each change; returns the unsubscribe. */
export function onN8n(f: () => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}

export const getN8n = () => state;

export const useN8n = () => useSyncExternalStore(onN8n, getN8n);

/** The one instance the UI shows (the list allows more later). */
export const firstInstance = (s: N8nState) => s.instances?.[0] ?? null;

const off = () => isPreview();

export async function loadN8n() {
  if (off()) return set({ instances: [], available: true });
  const got = await invoke<N8nInstance[]>("n8n_instances").then(
    (list) => ({ list, ok: true }),
    () => ({ list: [] as N8nInstance[], ok: false }),
  );
  const instances = got.list;
  const snaps = await Promise.all(instances.map((i) => invoke<N8nSnapshot | null>("n8n_snapshot", { id: i.id }).catch(() => null)));
  const snapshots: Record<string, N8nSnapshot> = {};
  for (const s of snaps) if (s) snapshots[s.id] = s;
  set({ instances, snapshots: { ...snapshots, ...state.snapshots }, available: got.ok });
}

/** Mount once: reads the instance, then hears each read of it. */
export function useN8nFeed() {
  useEffect(() => {
    void loadN8n();
    if (off()) return;
    const unlisten = listen<N8nSnapshot>(N8N_EVENT, (e) => set({ snapshots: { ...state.snapshots, [e.payload.id]: e.payload } }));
    return () => void unlisten.then((f) => f());
  }, []);
}

/** While mounted (the Pipelines page), the instance is read every 15 s. */
export function useN8nWatch() {
  useEffect(() => {
    if (off()) return;
    void invoke("n8n_watch", { open: true }).catch(() => undefined);
    return () => void invoke("n8n_watch", { open: false }).catch(() => undefined);
  }, []);
}

/** Test the address and key, then keep them; throws n8n's reason. */
export async function connectN8n(url: string, key: string): Promise<N8nInstance> {
  const inst = await invoke<N8nInstance>("n8n_connect", { url, key });
  const { [inst.id]: _old, ...snapshots } = state.snapshots;
  set({ instances: [...(state.instances ?? []).filter((i) => i.id !== inst.id), inst], snapshots });
  return inst;
}

export async function removeN8n(id: string) {
  await invoke("n8n_remove", { id });
  const { [id]: _gone, ...snapshots } = state.snapshots;
  set({ instances: (state.instances ?? []).filter((i) => i.id !== id), snapshots });
}

export const refreshN8n = (id: string) => invoke("n8n_refresh", { id }).catch(() => undefined);
