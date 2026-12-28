// Over a list narrowed to a project or a machine: to what, and a tap shows
// everything again.
import { Pressable, StyleSheet, Text } from "react-native";
import { C, R, SLOP, T } from "@/theme";
import { Glyph } from "./icons";

export function Narrowed({ words, onClear }: { words: string; onClear(): void }) {
  if (!words) return null;
  return (
    <Pressable onPress={onClear} hitSlop={SLOP} style={({ pressed }) => [styles.chip, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={`Showing only ${words}. Show everything`}>
      <Text style={styles.text} numberOfLines={1}>
        {words}
      </Text>
      <Glyph id="close" color={C.accent} size={12} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 7, minHeight: 34, paddingHorizontal: 13, borderRadius: R.pill, borderWidth: 1, borderColor: C.accent },
  text: { color: C.accent, fontSize: T.small, fontWeight: "600", flexShrink: 1 },
});
