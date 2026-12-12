// The app updating itself over the air (S72), from `observatory serve
// --updates` on the machine the build names (OBSERVATORY_UPDATES_URL when it
// was built on the Mac; app.config.js). expo-updates looks when the app
// starts and downloads in the background; this looks again when it comes to
// the front. A downloaded update starts at the next cold start, or at once
// from Machines › Update ready · Restart. A debug build, the web build and a
// build without an updates address do none of it.
import { AppState, Platform } from "react-native";
import * as Updates from "expo-updates";
import { shouldCheck } from "./appUpdate";

export const updatesOn = Platform.OS === "ios" && !__DEV__ && Updates.isEnabled;

let lastCheck: number | null = null;

/** Look for an update and download it if there is one. Errors land in
 *  useUpdates()'s checkError and downloadError, which Machines shows. */
export async function checkForUpdate(force = false) {
  const now = Date.now();
  if (!updatesOn || (!force && !shouldCheck(lastCheck, now))) return;
  lastCheck = now;
  try {
    const found = await Updates.checkForUpdateAsync();
    if (found.isAvailable) await Updates.fetchUpdateAsync();
  } catch {
    // Shown by Machines, from the updates state.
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

export const restartIntoUpdate = () => Updates.reloadAsync();
