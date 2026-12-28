// A thread's row that swipes (lib/swipe.ts): left puts it away (archives it,
// with Undo), right marks it read, or brings an archived one back. What it
// will do is written under it, and fills in as letting go would do it. A row
// with nothing to do on a side only gives a little.
import { useEffect, useRef, type ReactNode } from "react";
import { StyleSheet } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, { interpolate, interpolateColor, useAnimatedStyle, useDerivedValue, withTiming } from "react-native-reanimated";
import type { RowSwipes } from "@/nebula/rowSwipes";
import { SWIPE } from "@/nebula/decisionView";
import { haptic } from "@/lib/haptics";
import { useSwipe } from "@/lib/swipe";
import { track } from "@/metrics/track";
import { C, T } from "@/theme";

/** Time for the list to close up over a row that left it. */
const GONE_MS = 300;

export function SwipeRow({ swipes, children }: { swipes: RowSwipes; children: ReactNode }) {
  const { left, right } = swipes;
  const stayed = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(stayed.current), []);
  const swipe = useSwipe({
    left: !!left,
    right: !!right,
    onAct: (side) => {
      track("action", "row.swipe", { kind: side });
      if (side === "left") return haptic.tap();
      haptic.ok();
      right?.run();
    },
    // Not gone after all (its review is busy): back to its place.
    onGone: () => {
      if (!left?.run()) return swipe.back();
      // Put away, and still listed: Home's Recent and Tasks' Resolved have it.
      stayed.current = setTimeout(swipe.back, GONE_MS);
    },
  });
  const { x, side } = swipe;
  const armed = useDerivedValue(() => withTiming(side.value ? 1 : 0, { duration: 120 }));
  const onLeft = useAnimatedStyle(() => ({ opacity: x.value < 0 ? 1 : 0, backgroundColor: interpolateColor(armed.value, [0, 1], [C.raised, C.error]) }));
  const onRight = useAnimatedStyle(() => ({ opacity: x.value > 0 ? 1 : 0, backgroundColor: interpolateColor(armed.value, [0, 1], [C.raised, C.done]) }));
  const words = useAnimatedStyle(() => ({
    color: interpolateColor(armed.value, [0, 1], [C.text, C.accentInk]),
    opacity: interpolate(Math.abs(x.value), [16, SWIPE * 0.6], [0, 1], "clamp"),
  }));
  if (!left && !right) return children;
  return (
    <>
      {left ? (
        <Animated.View style={[styles.under, styles.left, onLeft]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Animated.Text style={[styles.text, words]}>{left.label}</Animated.Text>
        </Animated.View>
      ) : null}
      {right ? (
        <Animated.View style={[styles.under, styles.right, onRight]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Animated.Text style={[styles.text, words]}>{right.label}</Animated.Text>
        </Animated.View>
      ) : null}
      <GestureDetector gesture={swipe.gesture}>
        <Animated.View style={[styles.row, swipe.style]}>{children}</Animated.View>
      </GestureDetector>
    </>
  );
}

const styles = StyleSheet.create({
  row: { backgroundColor: C.panel },
  under: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, justifyContent: "center", paddingHorizontal: 22 },
  left: { alignItems: "flex-end" },
  right: { alignItems: "flex-start" },
  text: { fontSize: T.label, fontWeight: "700" },
});
