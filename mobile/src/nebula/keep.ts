// Reply boxes and unsent messages outlive the app: they're written to the
// phone as they change, and before a restart (a theme, an update), and read
// back at launch. A message that hadn't gone comes back as "Not sent", with
// Retry and Edit: it never goes by itself after a restart, since what its
// thread was doing may have changed. One its machine already holds (held.ts)
// is the exception: the machine sends it, and the phone asks how it stands.
import { AppState } from "react-native";
import { cacheDirectory, getInfoAsync } from "expo-file-system/legacy";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { allHeld, onHeld, restoreHeld } from "@shared/nebula/blockHeld";
import type { Values } from "@shared/nebula/blockForm";
import { attach, boxFiles, onAttachments, type KeptFile } from "./attachments";
import { allDrafts, onDrafts, restoreDrafts } from "./drafts";
import { onOutbox, restoreUnsent, unsentItems, type KeptItem } from "./outbox";

const KEY = "observatory.unsent";
const EVERY_MS = 400;
let timer: ReturnType<typeof setTimeout> | null = null;
let last = "";

/** Write them now (before a restart). */
export async function keepNow(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  const now = JSON.stringify({ drafts: allDrafts(), out: unsentItems().map((i) => ({ ...i, media: i.media?.flatMap(packed) })), files: boxFiles().flatMap(packed), blocks: allHeld() });
  if (now === last) return;
  last = now;
  await AsyncStorage.setItem(KEY, now).catch(() => {});
}

/** Picked files are the app's own copies, in its cache, whose folder may be
 *  another after an update: written down by where they are in it. One of the
 *  web preview's is gone with its page. */
const CACHE = cacheDirectory ?? "";
const PACKED = "cache:";
const packed = <F extends { uri: string }>(f: F): F[] => (f.uri.startsWith("blob:") ? [] : [CACHE && f.uri.startsWith(CACHE) ? { ...f, uri: PACKED + f.uri.slice(CACHE.length) } : f]);
/** Those of them iOS hasn't cleared away. */
async function here<F extends { uri: string }>(files: F[]): Promise<F[]> {
  const got = files.map((f) => (f.uri.startsWith(PACKED) ? { ...f, uri: CACHE + f.uri.slice(PACKED.length) } : f));
  const there = await Promise.all(got.map((f) => getInfoAsync(f.uri).then((i) => i.exists, () => false)));
  return got.filter((_, i) => there[i]);
}

const soon = () => {
  timer ??= setTimeout(() => void keepNow(), EVERY_MS);
};

/** Read them back, for the machines still paired, and keep them from here on. */
export async function startKeeping(hostIds: string[]): Promise<void> {
  try {
    const got = JSON.parse((await AsyncStorage.getItem(KEY)) ?? "{}") as { drafts?: Record<string, string>; out?: KeptItem[]; blocks?: Record<string, Values>; files?: KeptFile[] };
    const paired = (key: string) => hostIds.includes(key.split("/")[0]);
    restoreDrafts(Object.fromEntries(Object.entries(got.drafts ?? {}).filter(([k, v]) => paired(k) && typeof v === "string")));
    restoreHeld(Object.fromEntries(Object.entries(got.blocks ?? {}).filter(([k, v]) => paired(k) && !!v && typeof v === "object")));
    const out = (got.out ?? []).filter((i) => hostIds.includes(i.hostId));
    restoreUnsent(await Promise.all(out.map(async (i) => ({ ...i, media: await here(i.media ?? []) }))));
    for (const f of await here((got.files ?? []).filter((x) => hostIds.includes(x.hostId)))) attach(f.hostId, f.agentId, [f]);
  } catch {
    // Unreadable: start empty.
  }
  onDrafts(soon);
  onHeld(soon);
  onOutbox(soon);
  onAttachments(soon);
  AppState.addEventListener("change", (s) => {
    if (s !== "active") void keepNow();
  });
}
