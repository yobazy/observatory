// A working thread's line at the foot of its conversation (round 1): what
// it's doing by its log ("Running npm test"), else by its spinner, how long
// the spinner says it's been at it, and the last line its terminal printed,
// so there's no need to open the terminal to peek. A tap opens the
// terminal. Noted for the metrics: shown once per visit (`live_line.seen`),
// and tapped (`live_line.open`), beside the terminal fallbacks it's meant to
// make fewer.
import { useEffect, useRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { TStep } from "@shared/nebula/transcript";
import { doingLine } from "@shared/nebula/transcript";
import type { LiveLine as Live } from "@/nebula/liveLine";
import { terminalHref } from "@/nebula/routes";
import { track } from "@/metrics/track";
import { haptic } from "@/lib/haptics";
import { StatusDot } from "./StatusDot";
import { C, MONO, R } from "@/theme";

export function LiveLine({ hostId, agentId, step, live }: { hostId: string; agentId: string; step: TStep | null; live: Live | null }) {
  // The log's step says what; the spinner says it too, and for how long.
  const doing = step ? doingLine(step) : (live?.busy ?? "Working");
  const time = live?.took ?? null;
  const printed = live?.line && live.line !== doing && !doing.endsWith(live.line) ? live.line : null;

  const seen = useRef(false);
  useEffect(() => {
    if (printed && !seen.current) {
      seen.current = true;
      track("action", "live_line.seen", {}, hostId);
    }
  }, [printed, hostId]);

  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        track("action", "live_line.open", {}, hostId);
        router.push(terminalHref(hostId, agentId));
      }}
      accessibilityRole="button"
      accessibilityLabel={`${doing}${time ? `, ${time}` : ""}${printed ? `. Last printed: ${printed}` : ""}. Open the terminal`}
      accessibilityLiveRegion="polite"
      style={({ pressed }) => [styles.card, pressed && { backgroundColor: C.press }]}
    >
      <View style={styles.top}>
        <StatusDot status="running" size={7} />
        <Text style={styles.doing} numberOfLines={1}>
          {doing}
        </Text>
        {time ? <Text style={styles.time}>{time}</Text> : null}
        <Text style={styles.open}>Terminal ›</Text>
      </View>
      {printed ? (
        <Text style={styles.printed} numberOfLines={2}>
          {printed}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: 14, backgroundColor: C.panel, borderRadius: R.row, paddingHorizontal: 12, paddingVertical: 9, minHeight: 44, justifyContent: "center", gap: 4, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  top: { flexDirection: "row", alignItems: "center", gap: 4 },
  doing: { flex: 1, color: C.running, fontSize: 14 },
  time: { color: C.faint, fontSize: 13, fontVariant: ["tabular-nums"] },
  open: { color: C.accent, fontSize: 13, marginLeft: 8 },
  printed: { color: C.muted, fontFamily: MONO, fontSize: 12, lineHeight: 17, paddingLeft: 18 },
});
