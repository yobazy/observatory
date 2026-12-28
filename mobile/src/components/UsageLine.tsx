// On Home: the tightest plan limit on any machine ("Claude 34% · 3h 12m",
// S73), its dot in the meter's colour. A tap opens Usage, a screen of its
// own since S83; Settings › Usage is a row with the same line, its tile
// as the other settings' (calm-down round 1).
import { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { headline, rolled } from "@shared/nebula/planLimits";
import { useLimits, useLimitsWatch } from "@/nebula/limits";
import { useNow } from "@/lib/useNow";
import { haptic } from "@/lib/haptics";
import { C, LEVEL_COLOR, T } from "@/theme";
import { IconRow } from "./SettingRows";
import { TINT } from "./icons";
import { Glyph } from "@/components/icons";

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
  return all ? headline(rolled(all, now), now) : undefined;
}

/** Settings › Usage: the same line as a row that opens the meters. */
export function UsageRow() {
  const top = useHeadline();
  return (
    <IconRow
      icon="meter"
      // The tile says how close the tightest limit is, in the meters' colours.
      tint={top ? LEVEL_COLOR[top.level] : TINT.grey}
      ink={top ? C.accentInk : undefined}
      label="Plan limits"
      value={top ? top.text : top === null ? "Nothing used" : "–"}
      onPress={() => router.push("/usage")}
      a11y={top ? `Plan limits. ${top.text}` : "Plan limits"}
    />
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
      <Glyph id="right" color={C.faint} size={11} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", gap: 7, alignSelf: "flex-start", paddingHorizontal: 4, paddingVertical: 2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  text: { color: C.muted, fontSize: T.small, fontVariant: ["tabular-nums"], flexShrink: 1 },
});
