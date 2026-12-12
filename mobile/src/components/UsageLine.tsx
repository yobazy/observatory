// On Home: the tightest plan limit on any machine ("Claude 34% · 3h 12m",
// S73), its dot in the meter's colour. A tap opens Usage.
import { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { headline } from "@shared/nebula/planLimits";
import { useLimits, useLimitsWatch } from "@/nebula/limits";
import { useNow } from "@/lib/useNow";
import { haptic } from "@/lib/haptics";
import { C, LEVEL_COLOR } from "@/theme";

export function UsageLine() {
  useLimitsWatch();
  const byHost = useLimits();
  const all = useMemo(() => {
    const reports = Object.values(byHost).flatMap((e) => (e.report ? [e.report] : []));
    return reports.length ? { providers: reports.flatMap((r) => r.providers) } : null;
  }, [byHost]);
  const now = useNow(all);
  if (!all) return null;
  const top = headline(all, now);
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        router.navigate("/usage");
      }}
      accessibilityRole="button"
      accessibilityLabel={top ? `Usage limits. ${top.text}` : "Usage limits"}
      style={({ pressed }) => [styles.line, pressed && { opacity: 0.7 }]}
      hitSlop={6}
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
});
