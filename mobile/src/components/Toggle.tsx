// A switch: its knob slides over as the track fills with green, and turns
// round if it's tapped again on the way. Reduce Motion: it's simply over.
import { useEffect, useRef } from "react";
import { Animated, Pressable, StyleSheet, View } from "react-native";
import { haptic } from "@/lib/haptics";
import { SPRING } from "@/lib/joy";
import { native, useReduceMotion } from "@/lib/motion";
import { C, isLight } from "@/theme";

const WIDTH = 50;
const HEIGHT = 30;
const PAD = 2;
const KNOB = HEIGHT - 2 * PAD;

export function Toggle({ on, label, onChange, disabled }: { on: boolean; label: string; onChange(v: boolean): void; disabled?: boolean }) {
  const still = useReduceMotion();
  const t = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    if (still) return t.setValue(on ? 1 : 0);
    const go = Animated.spring(t, { ...SPRING.ui, toValue: on ? 1 : 0, overshootClamping: true, useNativeDriver: native });
    go.start();
    return () => go.stop();
  }, [on, still, t]);
  return (
    <Pressable
      disabled={disabled}
      onPress={() => {
        haptic.tap();
        onChange(!on);
      }}
      hitSlop={{ top: 7, bottom: 7, left: 10, right: 10 }}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled }}
      accessibilityLabel={label}
      style={[styles.track, disabled && styles.off]}
    >
      <View style={styles.edge} />
      <Animated.View style={[styles.fill, { opacity: t }]} />
      <Animated.View style={{ transform: [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [0, WIDTH - 2 * PAD - KNOB] }) }] }}>
        <View style={styles.knob} />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: { width: WIDTH, height: HEIGHT, borderRadius: HEIGHT / 2, padding: PAD, backgroundColor: C.raised },
  // Off, its edge says there's a switch here.
  edge: { ...StyleSheet.absoluteFill, borderRadius: HEIGHT / 2, borderWidth: 1.5, borderColor: C.idle },
  fill: { ...StyleSheet.absoluteFill, borderRadius: HEIGHT / 2, backgroundColor: C.done },
  knob: { width: KNOB, height: KNOB, borderRadius: KNOB / 2, backgroundColor: isLight ? "#ffffff" : C.text, shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  off: { opacity: 0.6 },
});
