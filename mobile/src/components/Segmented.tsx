// iOS's segmented control, drawn: two or three choices side by side, the
// picked one's raised plate sliding to it.
import { useEffect, useRef, useState } from "react";
import { Animated, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { haptic } from "@/lib/haptics";
import { SPRING } from "@/lib/joy";
import { native, useReduceMotion } from "@/lib/motion";
import { C, T, TAP } from "@/theme";

const PAD = 2;

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange(v: T): void }) {
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale > 1.3;
  const still = useReduceMotion();
  const at = Math.max(0, options.findIndex((o) => o.id === value));
  const x = useRef(new Animated.Value(at)).current;
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (still) return x.setValue(at);
    const go = Animated.spring(x, { ...SPRING.ui, toValue: at, overshootClamping: true, useNativeDriver: native });
    go.start();
    return () => go.stop();
  }, [at, still, x]);
  const each = (width - 2 * PAD) / options.length;
  // One under another in large text: there it's the row itself that's raised.
  const slides = !stacked && width > 0;
  return (
    <View style={[styles.wrap, stacked && { flexDirection: "column" }]} accessibilityRole="tablist" onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {slides ? <Animated.View pointerEvents="none" style={[styles.plate, styles.on, { width: each, transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [0, each] }) }] }]} /> : null}
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => {
              if (on) return;
              haptic.tap();
              onChange(o.id);
            }}
            style={({ pressed }) => [styles.seg, !stacked && { flex: 1 }, on && !slides && styles.on, pressed && !on && { opacity: 0.5 }]}
          >
            <Text style={[styles.label, on && { color: C.text, fontWeight: "600" }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", backgroundColor: C.panel, borderRadius: 9, padding: PAD, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  seg: { minHeight: TAP, alignItems: "center", justifyContent: "center", paddingVertical: 6, borderRadius: 7 },
  plate: { position: "absolute", top: PAD, bottom: PAD, left: PAD, borderRadius: 7 },
  on: { backgroundColor: C.raised },
  label: { textAlign: "center", color: C.muted, fontSize: T.small },
});
