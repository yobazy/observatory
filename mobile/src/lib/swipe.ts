// A card or a row pushed aside with a finger: left for one thing, right for
// another (a decision, a thread's row). It's followed beside the app's own
// work (react-native-gesture-handler and -reanimated, on the phone's UI
// thread), so it keeps up while an agent's news is being read. One buzz as
// letting go would do something, and letting go does what it said.
import { useLayoutEffect } from "react";
import { useWindowDimensions } from "react-native";
import { usePanGesture } from "react-native-gesture-handler";
import { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { swipeAct, swipeSide, type Side } from "@/nebula/decisionView";
import { haptic } from "./haptics";
import { SPRING } from "./joy";
import { useReduceMotion } from "./motion";

const buzz = () => haptic.press();

export interface Swipes {
  left: boolean;
  right: boolean;
  /** Let go with something to do. Right, it springs back; left, it slides off. */
  onAct(side: Side): void;
  /** Slid off the left, out of sight. */
  onGone(): void;
}

export function useSwipe({ left, right, onAct, onGone }: Swipes) {
  const still = useReduceMotion();
  /** Off to the side and out of sight, whichever way it's held. */
  const off = useWindowDimensions().width + 40;
  const x = useSharedValue(0);
  /** What letting go would do now, for what's under it to say. */
  const side = useSharedValue<Side | null>(null);
  const may = useSharedValue({ left, right, still, off });
  useLayoutEffect(() => may.set({ left, right, still, off }), [may, left, right, still, off]);
  const going = useSharedValue(false);
  const from = useSharedValue(0);
  const gesture = usePanGesture({
    activeOffsetX: [-14, 14],
    // Going down the page: not a swipe.
    failOffsetY: [-10, 10],
    onActivate: (e) => {
      "worklet";
      if (going.value) return;
      cancelAnimation(x);
      side.value = null;
      // From where it is, however far the finger went before it counted.
      from.value = x.value - e.translationX;
    },
    onUpdate: (e) => {
      "worklet";
      if (going.value) return;
      const to = from.value + e.translationX;
      const can = to < 0 ? may.value.left : may.value.right;
      // Only where there's something to do: else it gives a little and comes back.
      x.value = can ? to : Math.max(-18, Math.min(to * 0.15, 18));
      const next = can ? swipeSide(side.value, to, may.value.right) : null;
      if (next && next !== side.value) scheduleOnRN(buzz);
      side.value = next;
    },
    onDeactivate: (e) => {
      "worklet";
      if (going.value) return;
      const to = from.value + e.translationX;
      const can = to < 0 ? may.value.left : may.value.right;
      const act = e.canceled || !can ? null : swipeAct(side.value, to, e.velocityX / 1000, may.value.right);
      const v = e.velocityX;
      if (act === "left") {
        going.value = true;
        if (may.value.still) scheduleOnRN(onGone);
        else
          x.value = withSpring(-may.value.off, { ...SPRING.gesture, velocity: v, overshootClamping: true }, () => {
            "worklet";
            scheduleOnRN(onGone);
          });
      } else {
        side.value = null;
        x.value = may.value.still ? 0 : withSpring(0, { ...SPRING.gesture, velocity: v });
      }
      if (act) scheduleOnRN(onAct, act);
    },
  });
  /** Off to the left without a finger (its menu, VoiceOver). */
  const leave = () => {
    if (going.get()) return;
    going.set(true);
    if (still) return onGone();
    x.set(
      withSpring(-off, { ...SPRING.gesture, overshootClamping: true }, () => {
        "worklet";
        scheduleOnRN(onGone);
      }),
    );
  };
  /** It wasn't to go after all: back to its place. */
  const back = () => {
    going.set(false);
    side.set(null);
    x.set(still ? 0 : withSpring(0, SPRING.gesture));
  };
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return { gesture, x, side, style, leave, back };
}
