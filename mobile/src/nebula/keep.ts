// Reply boxes and unsent messages outlive the app: they're written to the
// phone as they change, and before a restart (a theme, an update), and read
// back at launch. A message that hadn't gone comes back as "Not sent", with
// Retry and Edit: it never goes by itself after a restart, since what its
// thread was doing may have changed. One its machine already holds (held.ts)
// is the exception: the machine sends it, and the phone asks how it stands.
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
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
  const now = JSON.stringify({ drafts: allDrafts(), out: unsentItems() });
  if (now === last) return;
  last = now;
  await AsyncStorage.setItem(KEY, now).catch(() => {});
}

const soon = () => {
  timer ??= setTimeout(() => void keepNow(), EVERY_MS);
};

/** Read them back, for the machines still paired, and keep them from here on. */
export async function startKeeping(hostIds: string[]): Promise<void> {
  try {
    const got = JSON.parse((await AsyncStorage.getItem(KEY)) ?? "{}") as { drafts?: Record<string, string>; out?: KeptItem[] };
    const paired = (key: string) => hostIds.includes(key.split("/")[0]);
    restoreDrafts(Object.fromEntries(Object.entries(got.drafts ?? {}).filter(([k, v]) => paired(k) && typeof v === "string")));
    restoreUnsent((got.out ?? []).filter((i) => hostIds.includes(i.hostId)));
  } catch {
    // Unreadable: start empty.
  }
  onDrafts(soon);
  onOutbox(soon);
  AppState.addEventListener("change", (s) => {
    if (s !== "active") void keepNow();
  });
}
