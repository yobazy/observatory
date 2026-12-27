// The app updating itself over the air (S72), from `observatory serve
// --updates` on the machine the build names (OBSERVATORY_UPDATES_URL when it
// was built on the Mac; app.config.js). expo-updates looks when the app
// starts and downloads in the background; this looks again when it comes to
// the front. A downloaded update starts at the next cold start, or at once
// from Home's Update ready card or Settings › App. A debug build, the web build and a
// build without an updates address do none of it.
import { AppState, Platform } from "react-native";
import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Updates from "expo-updates";
import { shouldCheck } from "./appUpdate";
import { flushMetrics, track } from "@/metrics/track";
import { keepNow } from "@/nebula/keep";

export const updatesOn = Platform.OS === "ios" && !__DEV__ && Updates.isEnabled;

let lastCheck: number | null = null;

/** Look for an update and download it if there is one. Errors land in
 *  useUpdates()'s checkError and downloadError, which Settings shows. */
export async function checkForUpdate(force = false) {
  const now = Date.now();
  if (!updatesOn || (!force && !shouldCheck(lastCheck, now))) return;
  lastCheck = now;
  try {
    const found = await Updates.checkForUpdateAsync();
    if (found.isAvailable) await Updates.fetchUpdateAsync();
  } catch {
    // Shown by Settings, from the updates state.
  }
}

let started = false;

export function startUpdates() {
  if (started || !updatesOn) return;
  started = true;
  // expo-updates already looked at launch (app.json's ON_LOAD).
  lastCheck = Date.now();
  AppState.addEventListener("change", (s) => {
    if (s === "active") void checkForUpdate();
  });
}

/** Restart into the update, the metrics sent first (S79). */
export async function restartIntoUpdate() {
  track("action", "update.apply");
  await Promise.all([flushMetrics(), keepNow()]);
  await Updates.reloadAsync();
}

/** An update has downloaded and waits to start (the badge on Home and its gear).
 *  `updatesOn` is fixed for a build, so the hook is always or never called. */
export function useUpdateReady(): boolean {
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return updatesOn ? Updates.useUpdates().isUpdatePending : false;
}

// The update Home's card was dismissed for, kept so it stays dismissed.
const DISMISSED = "observatory.updateDismissed";
let dismissed: string | null = null;
const subs = new Set<() => void>();
void AsyncStorage.getItem(DISMISSED).then((v) => {
  dismissed = v;
  subs.forEach((f) => f());
});

export const useDismissedUpdate = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => dismissed,
    () => dismissed,
  );

export function dismissUpdate(id: string) {
  dismissed = id;
  subs.forEach((f) => f());
  void AsyncStorage.setItem(DISMISSED, id).catch(() => {});
}
