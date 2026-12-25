// New task's bar over the keyboard on iOS: what Start will do, or why it
// didn't, and Start. It's drawn here, under the form and as tall as the
// keyboard, and not as iOS's own accessory bar (InputAccessoryView): iOS asks
// the task box for that as the box takes the keyboard, and it takes it as the
// form opens, before the bar is there to be found, so it never showed.
import { Platform, StyleSheet, Text, View } from "react-native";
import { useKeyboardHeight } from "@/lib/keyboard";
import { C, T } from "@/theme";
import { Button } from "./Button";

export function StartBar({ summary, problem, a11y, ready, busy, onStart }: { summary: string; problem: string; a11y: string; ready: boolean; busy: boolean; onStart(): void }) {
  const keyboard = useKeyboardHeight(true);
  if (Platform.OS !== "ios") return null;
  // Down, Start is in the header. The bar stays, flat, since iOS moves on the
  // keyboard's curve only what was there before it.
  const down = !keyboard;
  return (
    <View style={[styles.room, down ? styles.flat : { paddingBottom: keyboard }]} accessibilityElementsHidden={down} pointerEvents={down ? "none" : "auto"}>
      <View style={[styles.bar, down && styles.off]}>
        {/* A failed Start says why here too: the form's own line can be out of sight. */}
        {problem ? (
          <Text style={[styles.says, styles.error]} numberOfLines={2} accessibilityLiveRegion="polite">
            {problem}
          </Text>
        ) : (
          <Text style={styles.says} numberOfLines={1}>
            {summary}
          </Text>
        )}
        <Button small label="Start" a11y={a11y} disabled={!ready} busy={busy} onPress={onStart} style={styles.go} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  room: { backgroundColor: C.panel, overflow: "hidden" },
  flat: { height: 0 },
  // Its words keep their height in no room at all, so they aren't squashed on the way.
  off: { position: "absolute", top: 0, left: 0, right: 0 },
  bar: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  says: { flex: 1, color: C.muted, fontSize: T.small },
  error: { color: C.error },
  go: { minWidth: 88 },
});
