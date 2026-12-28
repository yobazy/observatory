// The way out of a screen that comes up over the others (New task, Add
// project, Pair a machine), at its top left as iOS has it. Pulling it down
// does the same; New task keeps what's typed either way.
import { Platform, Pressable, StyleSheet, Text } from "react-native";
import { router } from "expo-router";
import { haptic } from "@/lib/haptics";
import { C, SLOP, T } from "@/theme";

function leave() {
  haptic.tap();
  if (router.canGoBack()) router.back();
  else router.replace("/");
}

/** For those screens' options: iOS's own ×, or ours on the web. */
export const LEAVES =
  Platform.OS === "ios"
    ? { unstable_headerLeftItems: () => [{ type: "button" as const, label: "", icon: { type: "sfSymbol" as const, name: "xmark" as const }, tintColor: C.text, accessibilityLabel: "Cancel", onPress: leave }] }
    : { headerLeft: Cancel };

function Cancel() {
  return (
    <Pressable
      onPress={leave}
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
