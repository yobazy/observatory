// A card's one main button and its held answer (Decisions round 2), shared
// by the Decisions cards (DecisionReply.tsx) and the reader's reply card
// (ReplyCard.tsx): the button says what it sends ("Send ★ 1 A · 2 C",
// "Send 1 A · 2 B", "Fill ★ 2 of 3"), and an answer held a moment shows
// "Sending 1 B · 2 A…" with a bar running out, a tap to send it now, and Undo.
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Later } from "@/nebula/laterSend";
import type { mainOf } from "@/nebula/decisionView";
import { Countdown } from "./Countdown";
import { Press } from "./Motion";
import { C, R, T, TAP } from "@/theme";

export type Main = NonNullable<ReturnType<typeof mainOf>>;

export function MainButton({ main, onPress }: { main: Main; onPress(): void }) {
  const soft = main.kind === "fill";
  return (
    <Press onPress={onPress} style={[styles.main, soft && styles.mainSoft]} accessibilityRole="button" accessibilityLabel={main.a11y}>
      <Text style={[styles.mainText, soft && { color: C.accent }]} numberOfLines={1}>
        {main.label}
      </Text>
    </Press>
  );
}

export function HeldRow({ later, onNow, onUndo }: { later: Later; onNow(): void; onUndo(): void }) {
  return (
    <View style={styles.row}>
      <Pressable style={styles.now} onPress={onNow} accessibilityRole="button" accessibilityLabel={`Sending ${later.label.replace(/ · /g, ", ")}. Tap to send it now`}>
        <Text style={styles.going} accessibilityLiveRegion="polite">
          Sending {later.label}…
        </Text>
        <Countdown at={later.at} />
      </Pressable>
      <Press onPress={onUndo} style={styles.undo} accessibilityRole="button" accessibilityLabel={`Undo, don't send ${later.label.replace(/ · /g, ", ")}`}>
        <Text style={styles.undoText}>Undo</Text>
      </Press>
    </View>
  );
}

const styles = StyleSheet.create({
  main: { marginLeft: "auto", minHeight: TAP, maxWidth: "78%", paddingHorizontal: 16, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center" },
  mainSoft: { backgroundColor: "transparent", borderWidth: 1, borderColor: C.accent },
  mainText: { color: C.accentInk, fontSize: T.label, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: TAP },
  now: { flex: 1, gap: 6, paddingVertical: 4 },
  going: { color: C.muted, fontSize: T.small, fontWeight: "600" },
  undo: { minHeight: TAP, paddingHorizontal: 18, borderRadius: R.pill, backgroundColor: C.raised, alignItems: "center", justifyContent: "center" },
  undoText: { color: C.text, fontSize: T.label, fontWeight: "700" },
});
