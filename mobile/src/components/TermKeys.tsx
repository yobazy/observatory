// The keys a phone keyboard doesn't have, in a row over the terminal (S49's
// row, shared from src/web/termKeyBytes.ts): Esc, Tab, ⇧Tab, the arrows, ^C,
// ^D, ⏎, a sticky Ctrl for the next letter, and the text size.
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { TERM_KEYS, type TermKeyId } from "@shared/web/termKeyBytes";
import { haptic } from "@/lib/haptics";
import { C, MONO, T } from "@/theme";

export function TermKeys({
  ctrl,
  onKey,
  onCtrl,
  onSize,
  onKeyboard,
}: {
  ctrl: boolean;
  onKey(id: TermKeyId): void;
  onCtrl(): void;
  onSize(dir: 1 | -1): void;
  onKeyboard(): void;
}) {
  const key = (label: string, name: string, press: () => void, on = false) => (
    <Pressable
      key={name}
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ selected: on }}
      onPress={() => {
        haptic.tap();
        press();
      }}
      style={({ pressed }) => [styles.key, on && styles.on, pressed && { backgroundColor: C.press }]}
    >
      <Text style={[styles.label, on && { color: C.accentInk }]}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={styles.bar}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={styles.row}>
        {key("⌨", "Show or hide the keyboard", onKeyboard)}
        {key("Ctrl", "Control, for the next key", onCtrl, ctrl)}
        {TERM_KEYS.map((k) => key(k.label, k.name, () => onKey(k.id)))}
        {key("A−", "Smaller text", () => onSize(-1))}
        {key("A+", "Bigger text", () => onSize(1))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: C.panel, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  row: { gap: 6, paddingHorizontal: 8, paddingVertical: 7 },
  key: { minWidth: 42, minHeight: 40, paddingHorizontal: 10, borderRadius: 8, backgroundColor: C.raised, alignItems: "center", justifyContent: "center" },
  on: { backgroundColor: C.accent },
  label: { color: C.text, fontSize: T.label, fontFamily: MONO },
});
