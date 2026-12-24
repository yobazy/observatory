// The mark on anything that opens: › folded, turning down as it opens. One
// drawing, turned on the native driver, in place of a character swapped for
// another. Under Reduce Motion it's simply the other way.
import { useEffect, useRef } from "react";
import { Animated } from "react-native";
import { SPRING } from "@/lib/joy";
import { native, useReduceMotion } from "@/lib/motion";
import { C } from "@/theme";
import { Glyph } from "./index";

export function Chevron({ open = false, size = 12, color = C.faint }: { open?: boolean; size?: number; color?: string }) {
  const still = useReduceMotion();
  const t = useRef(new Animated.Value(open ? 1 : 0)).current;
  const was = useRef(open);
  useEffect(() => {
    if (was.current === open && !still) return;
    was.current = open;
    if (still) t.setValue(open ? 1 : 0);
    else Animated.spring(t, { toValue: open ? 1 : 0, ...SPRING.release, useNativeDriver: native }).start();
  }, [open, still, t]);
  return (
    <Animated.View style={{ transform: [{ rotate: t.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "90deg"] }) }] }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Glyph id="right" color={color} size={size} />
    </Animated.View>
  );
}
