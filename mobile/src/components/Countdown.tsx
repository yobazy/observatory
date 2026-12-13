// A thin bar running out until `at` (Decisions round 1): how long Undo is
// left for an answer held a moment before it goes. A transform on the
// native driver; nothing under Reduce Motion, where the words say it.
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import { native, useReduceMotion } from "@/lib/motion";
import { C } from "@/theme";

export function Countdown({ at }: { at: number }) {
  const still = useReduceMotion();
  const [width, setWidth] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still || !width) return;
    const left = Math.max(0, at - Date.now());
    const total = Math.max(left, 1);
    x.setValue(0);
    const run = Animated.timing(x, { toValue: -width, duration: total, easing: Easing.linear, useNativeDriver: native });
    run.start();
    return () => run.stop();
  }, [at, width, still, x]);
  if (still) return null;
  return (
    <View style={styles.track} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View style={[styles.fill, { transform: [{ translateX: x }] }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 3, borderRadius: 2, backgroundColor: C.raised, overflow: "hidden" },
  fill: { flex: 1, backgroundColor: C.accent },
});
