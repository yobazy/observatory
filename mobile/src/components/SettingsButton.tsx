// The way to Settings: a gear by Home's title, with how many things there
// want you (a machine not reached, an app update ready). Home's tab says the
// same number, so it's seen from the other tabs too.
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { useApp, useSockets } from "@/nebula/store";
import { haptic } from "@/lib/haptics";
import { useUpdateReady } from "@/lib/updater";
import { C, R, T } from "@/theme";

export function useSettingsCount(): number {
  const sockets = useSockets();
  const hosts = useApp((s) => s.hosts);
  const update = useUpdateReady();
  return hosts.filter((h) => sockets[h.id] === "down" || sockets[h.id] === "revoked").length + (update ? 1 : 0);
}

export function SettingsButton() {
  const n = useSettingsCount();
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        router.push("/settings");
      }}
      hitSlop={4}
      style={({ pressed }) => [styles.btn, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
      accessibilityLabel={n ? `Settings, ${n} to look at` : "Settings"}
    >
      <Gear />
      {n ? (
        <View style={styles.badge} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={styles.count} maxFontSizeMultiplier={1.3}>
            {n}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** A gear, its teeth four bars across a ring. */
function Gear() {
  return (
    <View style={styles.gear}>
      {[0, 45, 90, 135].map((deg) => (
        <View key={deg} style={[styles.tooth, { transform: [{ rotate: `${deg}deg` }] }]} />
      ))}
      <View style={styles.ring} />
    </View>
  );
}

const styles = StyleSheet.create({
  btn: { width: 36, height: 36, borderRadius: R.pill, backgroundColor: C.raised, alignItems: "center", justifyContent: "center" },
  gear: { width: 20, height: 20, alignItems: "center", justifyContent: "center" },
  tooth: { position: "absolute", width: 3.4, height: 19, borderRadius: 1.2, backgroundColor: C.muted },
  ring: { width: 14, height: 14, borderRadius: 7, borderWidth: 3.4, borderColor: C.muted, backgroundColor: C.raised },
  badge: { position: "absolute", top: -5, right: -5, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: "center", justifyContent: "center", backgroundColor: C.waiting, borderWidth: 1.5, borderColor: C.night },
  count: { color: C.accentInk, fontSize: T.tiny, lineHeight: 13, fontWeight: "700" },
});
