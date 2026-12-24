// "Drop to attach", over a thread while photos or videos are held over it.
import { StyleSheet, Text, View } from "react-native";
import { C, R, T } from "@/theme";

export function DropHint() {
  return (
    <View style={styles.hint} pointerEvents="none" accessibilityLiveRegion="polite">
      <View style={styles.card}>
        <Text style={styles.big}>Drop to attach</Text>
        <Text style={styles.small}>Photos and videos go up to its machine and into your reply</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hint: { ...StyleSheet.absoluteFill, backgroundColor: C.scrim, alignItems: "center", justifyContent: "center", padding: 24 },
  card: { borderRadius: R.card, borderWidth: 2, borderStyle: "dashed", borderColor: C.accent, backgroundColor: C.panel, paddingHorizontal: 22, paddingVertical: 18, alignItems: "center", gap: 6 },
  big: { color: C.text, fontSize: T.chevron, fontWeight: "700" },
  small: { color: C.muted, fontSize: T.note, textAlign: "center" },
});
