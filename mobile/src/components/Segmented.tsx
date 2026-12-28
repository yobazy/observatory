// iOS's segmented control, drawn: two or three choices side by side, the
// picked one's plate sliding to it. A finger slides the plate along too, and
// it settles on the choice it's let go over.
import { useLayoutEffect, useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { haptic } from "@/lib/haptics";
import { SPRING } from "@/lib/joy";
import { useReduceMotion } from "@/lib/motion";
import { C, R, T, TAP } from "@/theme";

const PAD = 3;
/** As tall as iOS's; the finger has TAP. */
const TALL = 36;

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange(v: T): void }) {
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale > 1.3;
  const still = useReduceMotion();
  const at = Math.max(0, options.findIndex((o) => o.id === value));
  const [width, setWidth] = useState(0);
  const each = (width - 2 * PAD) / options.length;
  /** Which choice the plate is over, and between which on the way. */
  const x = useSharedValue(at);
  const from = useSharedValue(0);
  const last = options.length - 1;
  useLayoutEffect(() => x.set(still ? at : withSpring(at, { ...SPRING.ui, overshootClamping: true })), [at, still, x]);
  const pick = (i: number) => {
    if (i === at) return;
    haptic.tap();
    onChange(options[i].id);
  };
  const slide = usePanGesture({
    enabled: !stacked && width > 0,
    activeOffsetX: [-6, 6],
    failOffsetY: [-12, 12],
    onActivate: (e) => {
      "worklet";
      from.value = x.value - e.translationX / each;
    },
    onUpdate: (e) => {
      "worklet";
      x.value = Math.min(last, Math.max(0, from.value + e.translationX / each));
    },
    onDeactivate: (e) => {
      "worklet";
      const to = e.canceled ? at : Math.round(x.value);
      x.value = still ? to : withSpring(to, { ...SPRING.ui, overshootClamping: true });
      scheduleOnRN(pick, to);
    },
  });
  const plate = useAnimatedStyle(() => ({ transform: [{ translateX: x.value * each }] }));
  // One under another in large text: there it's the row itself that's raised.
  const slides = !stacked && width > 0;
  return (
    <GestureDetector gesture={slide}>
      <View style={[styles.wrap, stacked && styles.stacked]} accessibilityRole="tablist" onLayout={(e) => setWidth(e.nativeEvent.layout.width)} collapsable={false}>
        {slides ? <Animated.View pointerEvents="none" style={[styles.plate, styles.on, { width: each }, plate]} /> : null}
        {options.map((o, i) => {
          const on = o.id === value;
          return (
            <Pressable
              key={o.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => pick(i)}
              hitSlop={{ top: (TAP - TALL) / 2, bottom: (TAP - TALL) / 2 }}
              style={({ pressed }) => [styles.seg, stacked ? styles.tall : { flex: 1 }, on && !slides && styles.on, pressed && !on && { opacity: 0.5 }]}
            >
              <Text style={[styles.label, on && { color: C.text, fontWeight: "600" }]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", backgroundColor: C.panel, borderRadius: R.pill, padding: PAD },
  stacked: { flexDirection: "column", borderRadius: R.card },
  seg: { minHeight: TALL - 2 * PAD, alignItems: "center", justifyContent: "center", borderRadius: R.row },
  tall: { minHeight: TAP, paddingVertical: 6 },
  plate: { position: "absolute", top: PAD, bottom: PAD, left: PAD, borderRadius: R.pill },
  on: { backgroundColor: C.raised },
  label: { textAlign: "center", color: C.muted, fontSize: T.small },
});
