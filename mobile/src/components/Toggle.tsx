// A switch: iOS's own there, in the app's green. The web preview's is drawn:
// its knob slides over as the track fills, and turns round if it's tapped
// again on the way. Reduce Motion: it's simply over.
import { useEffect, useRef, useState } from "react";
import { Animated, Platform, Pressable, StyleSheet, Switch, View } from "react-native";
import { haptic } from "@/lib/haptics";
import { SPRING } from "@/lib/joy";
import { native, useReduceMotion } from "@/lib/motion";
import { mixHex } from "@shared/nebula/palettes";
import { C, isLight } from "@/theme";

const WIDTH = 50;
const HEIGHT = 30;
const PAD = 2;
const KNOB = HEIGHT - 2 * PAD;

interface Props {
  on: boolean;
  label: string;
  /** Its promise, when the change takes a while: the switch waits where you put it. */
  onChange(v: boolean): void | Promise<unknown>;
  disabled?: boolean;
}

/** It gives its own tap under the finger. */
const Native = ({ on, label, onChange, disabled }: Props) => {
  const [put, setPut] = useState<boolean | null>(null);
  const change = (v: boolean) => {
    const going = onChange(v);
    if (!going) return;
    setPut(v);
    void going.finally(() => setPut(null)).catch(() => {});
  };
  return <Switch value={put ?? on} onValueChange={change} disabled={disabled || put !== null} trackColor={{ true: isLight ? C.done : GREEN }} accessibilityLabel={label} style={styles.native} />;
};
/** Deep enough for the white knob to stand on. */
const GREEN = mixHex(C.done, C.night, 0.72);

export const Toggle = Platform.OS === "ios" ? Native : Drawn;

function Drawn({ on, label, onChange, disabled }: Props) {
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
  native: { alignSelf: "center" },
  track: { width: WIDTH, height: HEIGHT, borderRadius: HEIGHT / 2, padding: PAD, backgroundColor: C.raised },
  // Off, its edge says there's a switch here.
  edge: { ...StyleSheet.absoluteFill, borderRadius: HEIGHT / 2, borderWidth: 1.5, borderColor: C.idle },
  fill: { ...StyleSheet.absoluteFill, borderRadius: HEIGHT / 2, backgroundColor: C.done },
  knob: { width: KNOB, height: KNOB, borderRadius: KNOB / 2, backgroundColor: isLight ? "#ffffff" : C.text, shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  off: { opacity: 0.6 },
});
