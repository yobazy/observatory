// A working thread's line at the foot of its conversation (round 1): what
// it's doing by its log ("Running npm test"), else by its spinner, how long
// the spinner says it's been at it, and the last line its terminal printed,
// so there's no need to open the terminal to peek. A tap opens the
// terminal. Noted for the metrics: shown (`onSeen`: the thread screen counts
// it once per visit, `live_line.seen`, however often this line comes and
// goes) and tapped (`live_line.open`), beside the terminal fallbacks it's
// meant to make fewer.
import { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { TStep } from "@shared/nebula/transcript";
import { doingLine } from "@shared/nebula/transcript";
import type { LiveLine as Live } from "@/nebula/liveLine";
import { terminalHref } from "@/nebula/routes";
import { track } from "@/metrics/track";
import { haptic } from "@/lib/haptics";
import { StatusDot } from "./StatusDot";
import { C, MONO, R, T, TAP } from "@/theme";
import { Glyph } from "@/components/icons";

/** The dot's size, and the gap after its box (StatusDot draws it in a box
 *  8 wider), so what it printed starts under what it's doing. */
const DOT = 7;
const GAP = 4;

/** `onSeen`: a printed line is on screen. */
export function LiveLine({ hostId, agentId, step, live, onSeen }: { hostId: string; agentId: string; step: TStep | null; live: Live | null; onSeen?: () => void }) {
  // The log's step says what; the spinner says it too, and for how long.
  const doing = step ? doingLine(step) : (live?.busy ?? "Working");
  const time = live?.took ?? null;
  const printed = live?.line && live.line !== doing && !doing.endsWith(live.line) ? live.line : null;

  const shown = !!printed;
  useEffect(() => {
    if (shown) onSeen?.();
  }, [shown, onSeen]);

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
        <StatusDot status="running" size={DOT} />
        <Text style={styles.doing} numberOfLines={1}>
          {doing}
        </Text>
        {time ? <Text style={styles.time}>{time}</Text> : null}
        <Text style={styles.open}>Terminal</Text>
        <Glyph id="right" color={C.accent} size={11} />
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
  card: { marginTop: 14, backgroundColor: C.panel, borderRadius: R.row, paddingHorizontal: 12, paddingVertical: 9, minHeight: TAP, justifyContent: "center", gap: 4, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  top: { flexDirection: "row", alignItems: "center", gap: GAP },
  doing: { flex: 1, color: C.running, fontSize: T.small },
  time: { color: C.faint, fontSize: T.note, fontVariant: ["tabular-nums"] },
  open: { color: C.accent, fontSize: T.note, marginLeft: 8 },
  printed: { color: C.muted, fontFamily: MONO, fontSize: T.caption, lineHeight: 17, paddingLeft: DOT + 8 + GAP },
});
