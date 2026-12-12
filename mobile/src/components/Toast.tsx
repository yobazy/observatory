import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useToast } from "@/nebula/toast";
import { C } from "@/theme";

export function Toast() {
  const t = useToast();
  const insets = useSafeAreaInsets();
  if (!t) return null;
  return (
    <View pointerEvents="none" style={[styles.wrap, { bottom: insets.bottom + 90 }]} accessibilityLiveRegion="polite">
      <Text style={styles.text}>{t.text}</Text>
    </View>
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
});
