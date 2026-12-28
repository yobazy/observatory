// A sheet under a finger (components/Sheet.tsx), followed on the phone's UI
// thread: caught wherever it is, on its way or not, and let go it closes or
// springs back at the finger's speed. The rules are joy.ts's.
import { usePanGesture, type NativeGesture } from "react-native-gesture-handler";
import { cancelAnimation, useSharedValue, withSpring, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { sheetAt, sheetGoes, SPRING } from "./joy";

/** How far past the screen's edge it goes, and starts from. */
export const UNDER = 40;

export interface SheetDrag {
  y: SharedValue<number>;
  tall: SharedValue<number>;
  by: SharedValue<{ open: boolean; held: boolean; still: boolean }>;
  scrolled: SharedValue<number>;
  /** It closes: the moment it's let go. */
  letGo(): void;
  /** It's out of sight. */
  landed(): void;
}

/** `list`: its scrolling rows, which take the finger until they're at their top. */
export function useSheetDrag({ y, tall, by, scrolled, letGo, landed }: SheetDrag, list?: NativeGesture) {
  const from = useSharedValue(0);
  const pulled = useSharedValue(false);
  const rows = !!list;
  return usePanGesture({
    activeOffsetY: rows ? [-10, 10] : [-4, 4],
    failOffsetX: rows ? [-16, 16] : [-10_000, 10_000],
    simultaneousWith: list,
    // At the touch, so one on its way stops under the finger.
    onBegin: () => {
      "worklet";
      pulled.value = false;
      if (by.value.open) cancelAnimation(y);
    },
    onActivate: (e) => {
      "worklet";
      if (!by.value.open) return;
      pulled.value = true;
      from.value = y.value - e.translationY;
    },
    onUpdate: (e) => {
      "worklet";
      if (!pulled.value) return;
      // The rows are still scrolling back: the sheet starts from here.
      if (rows && scrolled.value > 0 && y.value <= 0) {
        from.value = -e.translationY;
        return;
      }
      const at = from.value + e.translationY;
      y.value = rows ? Math.max(0, at) : sheetAt(at);
    },
    onFinalize: () => {
      "worklet";
      // A touch that wasn't a drag: on to its place.
      if (!pulled.value && by.value.open) y.value = by.value.still ? 0 : withSpring(0, SPRING.sheet);
    },
    onDeactivate: (e) => {
      "worklet";
      if (!pulled.value) return;
      const { open, held, still } = by.value;
      // Closed by something else while the finger had it: it goes, wherever it is.
      if (open && (e.canceled || held || !sheetGoes(y.value, e.velocityY / 1000, tall.value))) {
        y.value = still ? 0 : withSpring(0, { ...SPRING.flung, velocity: e.velocityY });
        return;
      }
      if (!still)
        y.value = withSpring(tall.value + UNDER, { ...SPRING.gesture, velocity: e.velocityY, overshootClamping: true }, (finished) => {
          "worklet";
          if (finished) scheduleOnRN(landed);
        });
      scheduleOnRN(letGo);
    },
  });
}
