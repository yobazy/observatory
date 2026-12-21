// Tells each paired machine what this phone holds its threads for (S160):
// words typed and not sent, messages that haven't gone, and the thread open in
// front of you, so its clean up leaves those worktrees be. The desktop app
// tells it of pins and flags (src/nebula/autocleanNote.ts).
import { useEffect } from "react";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useGlobalSearchParams, useSegments } from "expo-router";
import { holdsOf, shouldTell, type Hold, type Told } from "@shared/nebula/autocleanHolds";
import { attachedTo } from "./attachments";
import { conn, ready } from "./conns";
import { allDrafts } from "./drafts";
import { unsentItems } from "./outbox";
import { getApp } from "./store";

const KEY = "observatory.autoclean.client";
const EVERY_MS = 10_000;

/** What's held on one machine: the phone keys all it has by host and thread. */
function holdsOn(hostId: string, open: string | null): Hold[] {
  const here = `${hostId}/`;
  const drafts = Object.fromEntries(Object.entries(allDrafts()).flatMap(([k, text]) => (k.startsWith(here) ? [[k.slice(here.length), text]] : [])));
  const queue: Record<string, unknown[]> = {};
  for (const i of unsentItems()) if (i.hostId === hostId) (queue[i.agentId] ??= []).push(i);
  for (const agent of attachedTo(hostId)) (queue[agent] ??= []).push(agent);
  return holdsOf({ drafts, queue, open });
}

let client: string | null = null;
async function clientId(): Promise<string> {
  client ??= await AsyncStorage.getItem(KEY).catch(() => null);
  if (!client) {
    client = `phone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    await AsyncStorage.setItem(KEY, client).catch(() => {});
  }
  return client;
}

const told = new Map<string, Told>();

/** Mount once, in the app's frame. */
export function useAutocleanNote() {
  const at = useSegments() as string[];
  const p = useGlobalSearchParams<{ host?: string; id?: string }>();
  // A thread's page, or its terminal, changes or files.
  const open = at[0] === "h" && at[2] !== undefined && p.host && p.id ? `${p.host}/${p.id}` : null;
  useEffect(() => {
    const tell = async () => {
      const { hosts } = getApp();
      const id = await clientId();
      const front = AppState.currentState === "active";
      for (const h of hosts) {
        // Connected only once what was typed last time is read back (boot.ts).
        if (!ready(h.id)) continue;
        const mine = front && open?.startsWith(`${h.id}/`) ? open.slice(h.id.length + 1) : null;
        const holds = holdsOn(h.id, mine);
        const key = JSON.stringify(holds);
        const now = Date.now();
        if (!shouldTell(told.get(h.id), key, !!mine, now)) continue;
        told.set(h.id, { key, at: now, ok: true });
        void conn(h.id)
          .invoke("autoclean_note", { note: { client: id, desktop: false, holds, scripts: [] } })
          .catch(() => told.set(h.id, { key, at: now, ok: false }));
      }
    };
    void tell();
    const timer = setInterval(() => void tell(), EVERY_MS);
    const away = AppState.addEventListener("change", () => void tell());
    return () => {
      clearInterval(timer);
      away.remove();
    };
  }, [open]);
}
