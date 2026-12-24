// ⋯: the other actions of whatever it sits by, 44 points to tap and drawn
// the same everywhere.
import { Pressable, StyleSheet } from "react-native";
import { haptic } from "@/lib/haptics";
import { C, R } from "@/theme";
import { Glyph } from "./icons";

export function MoreButton({ label, onPress, color = C.muted }: { label: string; onPress(): void; color?: string }) {
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      hitSlop={6}
      style={({ pressed }) => [styles.box, pressed && { backgroundColor: C.press }]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Glyph id="more" color={color} size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({ box: { width: 32, height: 32, borderRadius: R.pill, alignItems: "center", justifyContent: "center" } });
