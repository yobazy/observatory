// The way out of a screen that comes up over the others (New task, Add
// project, Pair a machine), at its top left as iOS has it. Pulling it down
// does the same; New task keeps what's typed either way.
import { Pressable, StyleSheet, Text } from "react-native";
import { router } from "expo-router";
import { haptic } from "@/lib/haptics";
import { C, SLOP, T } from "@/theme";

export function Cancel() {
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        if (router.canGoBack()) router.back();
        else router.replace("/");
      }}
      hitSlop={SLOP}
      style={({ pressed }) => pressed && { opacity: 0.5 }}
      accessibilityRole="button"
    >
      <Text style={styles.text} maxFontSizeMultiplier={1.3}>
        Cancel
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({ text: { color: C.accent, fontSize: T.title, paddingHorizontal: 6 } });
