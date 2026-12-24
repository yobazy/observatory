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
  // Down, or on Android: Start is in the header.
  if (Platform.OS !== "ios" || !keyboard) return null;
  return (
    <View style={{ paddingBottom: keyboard, backgroundColor: C.panel }}>
      <View style={styles.bar}>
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
  bar: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  says: { flex: 1, color: C.muted, fontSize: T.small },
  error: { color: C.error },
  go: { minWidth: 88 },
});
