// Which paired machine something happens on: one chip per machine, the
// picked one filled, with a dot for whether the app reaches it now. Picking
// another is the caller's to act on.
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Host } from "@/api/hosts";
import { useApp, useSockets } from "@/nebula/store";
import { haptic } from "@/lib/haptics";
import { C, R, T, TAP } from "@/theme";

export function MachinePick({ value, onPick }: { value: string | null; onPick(host: Host): void }) {
  const hosts = useApp((s) => s.hosts);
  const sockets = useSockets();
  return (
    <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="Machine">
      {hosts.map((h) => {
        const on = h.id === value;
        const st = sockets[h.id];
        const dot = st === "up" ? C.done : st === "connecting" ? C.amber : C.error;
        return (
          <Pressable
            key={h.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            onPress={() => {
              if (on) return;
              haptic.tap();
              onPick(h);
            }}
            style={({ pressed }) => [styles.chip, pressed && { backgroundColor: C.press }, on && styles.on]}
          >
            <View style={[styles.dot, { backgroundColor: dot }, on && styles.ringed]} />
            <Text style={[styles.label, on && { color: C.accentInk }]} numberOfLines={1}>
              {h.name}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { flexDirection: "row", alignItems: "center", gap: 7, borderRadius: R.pill, backgroundColor: C.raised, paddingHorizontal: 14, paddingVertical: 8, minHeight: TAP, maxWidth: "100%" },
  on: { backgroundColor: C.accent },
  dot: { width: 7, height: 7, borderRadius: 4 },
  // On the filled chip, an edge to tell it by.
  ringed: { width: 11, height: 11, borderRadius: 6, borderWidth: 2, borderColor: C.accentInk },
  label: { color: C.text, fontSize: T.label, flexShrink: 1 },
});
