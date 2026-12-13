// On Home: the tightest plan limit on any machine ("Claude 34% · 3h 12m",
// S73), its dot in the meter's colour. A tap opens Usage, a screen of its
// own since S83; Settings › Usage is a row with the same line.
import { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { headline } from "@shared/nebula/planLimits";
import { useLimits, useLimitsWatch } from "@/nebula/limits";
import { useNow } from "@/lib/useNow";
import { haptic } from "@/lib/haptics";
import { C, LEVEL_COLOR, R } from "@/theme";

/** The tightest limit across the machines; undefined before any machine
 *  has said. */
function useHeadline() {
  useLimitsWatch();
  const byHost = useLimits();
  const all = useMemo(() => {
    const reports = Object.values(byHost).flatMap((e) => (e.report ? [e.report] : []));
    return reports.length ? { providers: reports.flatMap((r) => r.providers) } : null;
  }, [byHost]);
  const now = useNow(all);
  return all ? headline(all, now) : undefined;
}

/** Settings › Usage: the same line as a row that opens the meters. */
export function UsageRow() {
  const top = useHeadline();
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        router.push("/usage");
      }}
      accessibilityRole="button"
      accessibilityLabel={top ? `Plan limits. ${top.text}` : "Plan limits"}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.press }]}
    >
      <View style={[styles.dot, { backgroundColor: top ? LEVEL_COLOR[top.level] : C.idle }]} />
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>Plan limits</Text>
        <Text style={styles.rowSub} numberOfLines={1}>
          {top ? top.text : top === null ? "Nothing used yet" : "Each machine's, once it says"}
        </Text>
      </View>
      <Text style={styles.rowChev}>›</Text>
    </Pressable>
  );
}

export function UsageLine() {
  const top = useHeadline();
  if (top === undefined) return null;
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        router.push("/usage");
      }}
      accessibilityRole="button"
      accessibilityLabel={top ? `Usage limits. ${top.text}` : "Usage limits"}
      style={({ pressed }) => [styles.line, pressed && { opacity: 0.7 }]}
      hitSlop={12}
    >
      <View style={[styles.dot, { backgroundColor: top ? LEVEL_COLOR[top.level] : C.idle }]} />
      <Text style={styles.text} numberOfLines={1}>
        {top ? top.text : "Usage limits"}
      </Text>
      <Text style={styles.chev}>›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", gap: 7, alignSelf: "flex-start", paddingHorizontal: 4, paddingVertical: 2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  text: { color: C.muted, fontSize: 14, fontVariant: ["tabular-nums"], flexShrink: 1 },
  chev: { color: C.faint, fontSize: 15 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: C.panel, borderRadius: R.card, paddingHorizontal: 16, paddingVertical: 12, minHeight: 60 },
  rowTitle: { color: C.text, fontSize: 17, fontWeight: "600" },
  rowSub: { color: C.faint, fontSize: 13, marginTop: 2, fontVariant: ["tabular-nums"] },
  rowChev: { color: C.faint, fontSize: 22 },
});
