// Motion on the phone (S82): iOS's Reduce Motion followed live, the native
// driver where there is one, a layout change animated (a row leaving, a
// section folding), and Settings › App › Celebrations, which a moment of
// joy asks before it shows. The rules themselves are lib/joy.ts.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, LayoutAnimation, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { DUR, Once, ReduceMotion, statusHaptic } from "./joy";
import { getApp, subscribe } from "@/nebula/store";
import { currentThread } from "@/push/push";
import { SNAPPY, T } from "@shared/nebula/motion";
import { haptic } from "./haptics";
import { track } from "@/metrics/track";

/** Transforms and opacity run on the native side, off the JS thread; the web
 *  build has no native side. */
export const native = Platform.OS !== "web";

const reduce = new ReduceMotion(AccessibilityInfo as never);

/** Whether everything should hold still: Reduce Motion is on (or not read yet). */
export const stillNow = reduce.still;

/** The same, as a hook that follows the switch while the app runs. */
export const useReduceMotion = () => useSyncExternalStore(reduce.subscribe, reduce.still, reduce.still);

/** Animate the next layout change, for a discrete one only (a row coming
 *  or going, a section folding at a tap), never a stream of them: what
 *  appears and goes fades, and the rest move on the ui spring (snappy,
 *  springDamping 1 − bounce, as the desktop's --t-ui). Nothing under Reduce
 *  Motion, nor on the web build (which has no LayoutAnimation). */
export function layoutNext(ms: number = T.ui) {
  if (!native || stillNow()) return;
  LayoutAnimation.configureNext({
    duration: ms,
    create: { type: "easeInEaseOut", property: "opacity", duration: DUR.base },
    update: { type: "spring", springDamping: 1 - SNAPPY },
    delete: { type: "easeInEaseOut", property: "opacity", duration: DUR.base },
  });
}

/** Animate the layout when `sig` (what a list shows, its keys joined)
 *  changes: a row answered slides away, the rest close up. Not on the first
 *  render. Asked during render, so it's set before the change commits. */
export function useLayoutOnChange(sig: string) {
  const last = useRef<string | null>(null);
  if (last.current !== null && last.current !== sig) layoutNext();
  last.current = sig;
}

// ---- Celebrations ------------------------------------------------------

const KEY = "observatory.celebrations";
let on = true;
const subs = new Set<() => void>();
void AsyncStorage.getItem(KEY).then(
  (v) => {
    if (v === "off") {
      on = false;
      subs.forEach((f) => f());
    }
  },
  () => {},
);

export const useCelebrations = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => on,
    () => on,
  );

export function setCelebrations(next: boolean) {
  on = next;
  subs.forEach((f) => f());
  void AsyncStorage.setItem(KEY, next ? "on" : "off").catch(() => {});
}

export const once = new Once();

/** A moment of joy, if it's earned: Celebrations on and this event not had
 *  yet (`gap`: not within that many ms). It buzzes for success and is
 *  counted (its kind only) in the workflow metrics. True when it should show. */
export function celebrate(key: string, kind: "all_clear" | "merged" | "paired", opts: { gap?: number; hostId?: string } = {}): boolean {
  if (!on) return false;
  const fresh = opts.gap ? once.every(key, Date.now(), opts.gap) : once.take(key);
  if (!fresh) return false;
  haptic.ok();
  track("action", "celebration", { kind }, opts.hostId ?? null);
  return true;
}

// ---- A thread's status, felt -------------------------------------------

/** A thread starting to wait on you buzzes a warning, a turn finishing a
 *  success: at the moment it happens, once however many moved together,
 *  and only while the app is in front. Mounted once, at the root. */
export function useStatusHaptics() {
  useEffect(() => {
    let before = new Map<string, string>();
    const look = () => {
      const after = new Map<string, string>();
      for (const [host, live] of Object.entries(getApp().live)) {
        if (!live.world.loaded) continue;
        for (const a of Object.values(live.world.agents)) after.set(`${host}/${a.id}`, a.status);
      }
      const felt = AppState.currentState === "active" ? statusHaptic(before, after, currentThread()) : null;
      before = after;
      if (felt) haptic[felt]();
    };
    look();
    return subscribe(look);
  }, []);
}
