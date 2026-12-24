// A thread's status as the desktop shows it: one dot, loud only when it
// needs you; working says so by breathing (still under Reduce Motion).
import { memo, useEffect, useRef } from "react";
import { Animated, Easing, View } from "react-native";
import type { AgentStatus } from "@shared/nebula/types";
import { native, useReduceMotion } from "@/lib/motion";
import { useAwake } from "@/nebula/asleep";
import { STATUS_COLOR } from "@/theme";

export const StatusDot = memo(function StatusDot({ status, size = 10 }: { status: AgentStatus; size?: number }) {
  const pulse = useRef(new Animated.Value(1)).current;
  const still = useReduceMotion();
  const awake = useAwake();
  const working = status === "running" && !still && awake;
  useEffect(() => {
    if (!working) return pulse.setValue(1);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.35, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: native }),
        Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [working, pulse]);
  const color = STATUS_COLOR[status];
  const hollow = status === "terminated" || status === "disconnected";
  return (
    <View style={{ width: size + 8, height: size + 8, alignItems: "center", justifyContent: "center" }}>
      {status === "needs_feedback" && (
        <View style={{ position: "absolute", width: size + 8, height: size + 8, borderRadius: size, backgroundColor: color, opacity: 0.22 }} />
      )}
      <Animated.View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: hollow ? "transparent" : color,
          borderWidth: hollow ? 1.5 : 0,
          borderColor: color,
          opacity: pulse,
        }}
      />
    </View>
  );
});
