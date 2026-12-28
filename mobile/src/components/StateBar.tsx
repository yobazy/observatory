// The Tasks tab's states at a glance (calm-down round 1): a pill per state
// that has any, its dot, count and name. A pill narrows the list to
// that state; tapped again, everything shows. They're one line, which scrolls.
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { RollingCount } from "./Motion";
import { C, R, T } from "@/theme";

export interface StateCount<K extends string> {
  key: K;
  label: string;
  count: number;
  color: string;
}

export function StateBar<K extends string>({ states, on, onPick }: { states: StateCount<K>[]; on: K | null; onPick(key: K | null): void }) {
  // The picked one stays, even at none, so it can be tapped off.
  const shown = states.filter((s) => s.count > 0 || s.key === on);
  return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.row} contentContainerStyle={styles.pills}>
        {shown.map((s) => {
          const picked = on === s.key;
          return (
            <Pressable
              key={s.key}
              onPress={() => onPick(picked ? null : s.key)}
              hitSlop={{ top: 5, bottom: 5 }}
              style={({ pressed }) => [styles.pill, picked && { borderColor: s.color, backgroundColor: C.raised }, pressed && { backgroundColor: C.press }]}
              accessibilityRole="button"
              accessibilityState={{ selected: picked }}
              accessibilityLabel={`${s.label}, ${s.count}${picked ? ". Showing only these" : ""}`}
            >
              <View style={[styles.dot, { backgroundColor: s.color }]} />
              <RollingCount value={s.count} style={styles.count} />
              <Text style={[styles.label, picked && { color: C.text }]} numberOfLines={1}>
                {s.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
  );
}

const styles = StyleSheet.create({
  // One line, out to the screen's edges (Tasks' 16 points).
  // Its own room above and below, or a pill's reach would stop at its edge.
  row: { marginHorizontal: -16, marginVertical: -5, flexGrow: 0 },
  pills: { gap: 6, paddingHorizontal: 16, paddingVertical: 5 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 34, paddingHorizontal: 11, borderRadius: R.pill, borderWidth: 1, borderColor: C.line },
  dot: { width: 8, height: 8, borderRadius: 4 },
  count: { color: C.text, fontSize: T.small, fontWeight: "700", fontVariant: ["tabular-nums"] },
  label: { color: C.muted, fontSize: T.small },
});
