// Home's word that an update of the app has downloaded (S75, as Orca's
// MobileHomeAppUpdateCard): "Update ready · Restart", and ✕ to put it away
// until the next update. Nothing in builds without updates.
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useUpdates } from "expo-updates";
import { readyCard } from "@/lib/appUpdate";
import { dismissUpdate, restartIntoUpdate, updatesOn, useDismissedUpdate } from "@/lib/updater";
import { haptic } from "@/lib/haptics";
import { C, R, T } from "@/theme";
import { Glyph } from "@/components/icons";

export function UpdateCard() {
  return updatesOn ? <Card /> : null;
}

function Card() {
  const u = useUpdates();
  const id = readyCard(u, useDismissedUpdate());
  if (!id) return null;
  return (
    <View style={styles.card}>
      <Pressable
        onPress={() => {
          haptic.press();
          void restartIntoUpdate();
        }}
        disabled={u.isRestarting}
        accessibilityRole="button"
        style={styles.main}
      >
        <Text style={styles.title}>Update ready</Text>
        <Text style={styles.go}>Restart</Text>
      </Pressable>
      <Pressable onPress={() => dismissUpdate(id)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Not now" style={styles.x}>
        <Glyph id="close" color={C.muted} size={13} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", backgroundColor: C.panel, borderRadius: R.card, borderWidth: StyleSheet.hairlineWidth, borderColor: C.accent },
  main: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 11 },
  title: { color: C.text, fontSize: T.label, fontWeight: "600" },
  go: { color: C.accent, fontSize: T.label, fontWeight: "700" },
  x: { paddingHorizontal: 14, paddingVertical: 11 },
});
