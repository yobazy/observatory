// Quiet hours: a stretch of the day (set in Settings, on the phone or here)
// when the app makes no sound and puts up no banners, and the phone isn't
// pushed (S98). 22:00 to 08:00 every day unless changed or turned off. The
// badge and the menu bar still count.
import { getState } from "./store.ts";
import { quietAt, readPushPrefs, type PushPrefKeys } from "./pushPrefs.ts";

/** Whether now falls in the quiet hours set in Settings. */
export function isQuietNow(now = new Date()): boolean {
  return inQuietHours(getState().prefs, now);
}

/** Whether `now` falls in the quiet hours these prefs set (pushPrefs.ts). */
export function inQuietHours(prefs: PushPrefKeys, now: Date): boolean {
  return quietAt(readPushPrefs(prefs), now);
}
