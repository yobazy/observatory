// The Tasks tab's states at a glance (calm-down round 1): one thin bar split
// by how many are in each state, in its colour, and under it a pill per
// state that has any, its dot, count and name. A pill narrows the list to
// that state; tapped again, everything shows. Replaces the five count tiles.
import { Pressable, StyleSheet, Text, View } from "react-native";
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
  const total = states.reduce((n, s) => n + s.count, 0);
  return (
    <View style={styles.wrap}>
      <View style={styles.bar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {total ? (
          shown.filter((s) => s.count > 0).map((s) => <View key={s.key} style={{ flex: s.count, backgroundColor: s.color, opacity: on && on !== s.key ? 0.3 : 1 }} />)
        ) : (
          <View style={{ flex: 1, backgroundColor: C.raised }} />
        )}
      </View>
      <View style={styles.pills}>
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
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  bar: { flexDirection: "row", height: 6, borderRadius: 3, overflow: "hidden", gap: 2 },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 34, paddingHorizontal: 11, borderRadius: R.pill, borderWidth: 1, borderColor: C.line },
  dot: { width: 8, height: 8, borderRadius: 4 },
  count: { color: C.text, fontSize: T.small, fontWeight: "700", fontVariant: ["tabular-nums"] },
  label: { color: C.muted, fontSize: T.small },
});
