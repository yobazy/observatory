// A card's one main button and its held answer (Decisions round 2), shared
// by the Decisions cards (DecisionReply.tsx) and the reader's reply card
// (ReplyCard.tsx): the button says what it sends ("Send ★ 1 A · 2 C",
// "Send 1 A · 2 B", "Fill ★ 2 of 3"), and an answer held a moment shows
// "Sending 1 B · 2 A…" with a bar running out, a tap to send it now, and Undo.
// Round 3: at large text the button takes the row's width and two lines
// rather than cut "Send ★ 1 B · 2 A + note" short; the held row says
// "+ note" (and VoiceOver "and your note"); `going` is the cards' one style
// for an answer on its way.
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { Later } from "@/nebula/laterSend";
import type { mainOf } from "@/nebula/decisionView";
import { Countdown } from "./Countdown";
import { Press } from "./Motion";
import { C, LH, R, T, TAP } from "@/theme";

export type Main = NonNullable<ReturnType<typeof mainOf>>;

export function MainButton({ main, onPress }: { main: Main; onPress(): void }) {
  const soft = main.kind === "fill";
  const big = useWindowDimensions().fontScale > 1.3;
  return (
    <Press onPress={onPress} style={[styles.main, big && styles.mainBig, soft && styles.mainSoft]} accessibilityRole="button" accessibilityLabel={main.a11y}>
      <Text style={[styles.mainText, soft && { color: C.accent }]} numberOfLines={big ? 2 : 1}>
        {main.label}
      </Text>
    </Press>
  );
}

/** "1 B · 2 A + note" as VoiceOver says it. */
const spoken = (label: string) => label.replace(/ · /g, ", ").replace(/ \+ note$/, " and your note");

export function HeldRow({ later, onNow, onUndo }: { later: Later; onNow(): void; onUndo(): void }) {
  return (
    <View style={styles.row}>
      <Pressable style={styles.now} onPress={onNow} accessibilityRole="button" accessibilityLabel={`Sending ${spoken(later.label)}. Tap to send it now`}>
        <Text style={going.text} accessibilityLiveRegion="polite">
          Sending {later.label}…
        </Text>
        <Countdown at={later.at} />
      </Pressable>
      <Press onPress={onUndo} style={styles.undo} accessibilityRole="button" accessibilityLabel={`Undo, don't send ${spoken(later.label)}`}>
        <Text style={styles.undoText}>Undo</Text>
      </Press>
    </View>
  );
}

/** An answer on its way ("Sending 1 B…"), on every card. */
export const going = StyleSheet.create({ text: { color: C.muted, fontSize: T.small, lineHeight: LH.small, fontWeight: "600" } });

const styles = StyleSheet.create({
  main: { marginLeft: "auto", minHeight: TAP, maxWidth: "78%", paddingHorizontal: 16, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center" },
  // Large text: the row's width and two lines, its corners a row's.
  mainBig: { maxWidth: "100%", flexShrink: 1, paddingVertical: 8, borderRadius: R.row },
  mainSoft: { backgroundColor: "transparent", borderWidth: 1, borderColor: C.accent },
  mainText: { color: C.accentInk, fontSize: T.label, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: TAP },
  now: { flex: 1, gap: 6, paddingVertical: 4 },
  undo: { minHeight: TAP, paddingHorizontal: 18, borderRadius: R.pill, backgroundColor: C.raised, alignItems: "center", justifyContent: "center" },
  undoText: { color: C.text, fontSize: T.label, fontWeight: "700" },
});
