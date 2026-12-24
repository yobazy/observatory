// The ways to Your week (S181): Home's line for a review you haven't seen,
// and a row in Settings.
import { Pressable, StyleSheet, Text } from "react-native";
import { router } from "expo-router";
import { outcomeText, unseen } from "@shared/nebula/week";
import { useWeek } from "@/metrics/week";
import { haptic } from "@/lib/haptics";
import { C, LH, R, T, TAP } from "@/theme";
import { IconRow } from "./SettingRows";
import { TINT } from "./icons";

export function WeekLine({ on }: { on: boolean }) {
  const r = unseen(useWeek(on).week);
  if (!r) return null;
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        router.push("/week");
      }}
      accessibilityRole="button"
      style={({ pressed }) => [styles.card, pressed && { backgroundColor: C.press }]}
    >
      <Text style={styles.title}>Your week: {outcomeText(r).toLowerCase()}</Text>
      <Text style={styles.line} numberOfLines={1}>
        {r.suggestions[0].title}
      </Text>
    </Pressable>
  );
}

export function WeekRow() {
  return <IconRow icon="chart" tint={TINT.orange} label="Your week" onPress={() => router.push("/week")} a11y="Your week, and what's worth fixing" />;
}

const styles = StyleSheet.create({
  card: { minHeight: TAP, justifyContent: "center", gap: 2, padding: 14, backgroundColor: C.panel, borderRadius: R.card, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  title: { color: C.text, fontSize: T.body, lineHeight: LH.body, fontWeight: "600" },
  line: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
});
