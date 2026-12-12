// S82: the toast rises in and fades out rather than popping, keeping its
// words while it goes; it simply shows and goes under Reduce Motion. A sent
// reply's is green.
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useToast } from "@/nebula/toast";
import { DUR, SPRING } from "@/lib/joy";
import { native, useReduceMotion } from "@/lib/motion";
import { C } from "@/theme";

export function Toast() {
  const t = useToast();
  const insets = useSafeAreaInsets();
  const still = useReduceMotion();
  const [text, setText] = useState<string | null>(t?.text ?? null);
  const [ok, setOk] = useState(false);
  const v = useRef(new Animated.Value(t ? 1 : 0)).current;
  useEffect(() => {
    if (t) {
      setText(t.text);
      setOk(!!t.ok);
      if (still) return v.setValue(1);
      v.setValue(0);
      Animated.spring(v, { toValue: 1, ...SPRING.sheet, useNativeDriver: native }).start();
    } else if (still) {
      v.setValue(0);
      setText(null);
    } else {
      Animated.timing(v, { toValue: 0, duration: DUR.quick, easing: Easing.in(Easing.quad), useNativeDriver: native }).start(({ finished }) => finished && setText(null));
    }
  }, [t, still, v]);
  if (!text) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.wrap, ok && styles.ok, { bottom: insets.bottom + 90, opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] }]}
      accessibilityLiveRegion="polite"
    >
      <Text style={[styles.text, ok && styles.okText]}>{text}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    alignSelf: "center",
    backgroundColor: C.raised,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  text: { color: C.text, fontSize: 14, fontWeight: "500" },
  ok: { backgroundColor: C.done, borderColor: C.done },
  okText: { color: C.accentInk, fontSize: 15, fontWeight: "800" },
});
