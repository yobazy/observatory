// New task's foot: what Start will do, or why it didn't, and Start, the one
// place it is. It rides on the keyboard, and sits at the screen's foot when
// that's down. It's drawn here, under the form and as tall as the keyboard,
// and not as iOS's own accessory bar (InputAccessoryView): iOS asks the task
// box for that as the box takes the keyboard, and it takes it as the form
// opens, before the bar is there to be found, so it never showed.
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useKeyboardHeight } from "@/lib/keyboard";
import { C, LH, T } from "@/theme";
import { Button } from "./Button";

export function StartBar({ summary, problem, a11y, ready, busy, onStart }: { summary: string; problem: string; a11y: string; ready: boolean; busy: boolean; onStart(): void }) {
  const keyboard = useKeyboardHeight(true);
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.room, { paddingBottom: keyboard || insets.bottom }]}>
      <View style={styles.bar}>
        {/* A failed Start says why here too: the form's own line can be out of sight. */}
        <Text style={[styles.says, problem ? styles.error : null]} numberOfLines={2} accessibilityLiveRegion={problem ? "polite" : "none"}>
          {problem || summary}
        </Text>
        <Button small label="Start" a11y={a11y} disabled={!ready} busy={busy} onPress={onStart} style={styles.go} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  room: { backgroundColor: C.panel },
  bar: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  says: { flex: 1, color: C.muted, fontSize: T.small, lineHeight: LH.small },
  error: { color: C.error },
  go: { minWidth: 88 },
});
