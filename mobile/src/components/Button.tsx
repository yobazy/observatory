// A button with words in it: the screen's one main action (`accent`), or a
// plain one beside it. Off, it's a quiet shape with readable words, never a
// faded accent; busy, it keeps its size and spins.
import type { ReactNode } from "react";
import { ActivityIndicator, StyleSheet, Text, type StyleProp, type ViewStyle } from "react-native";
import { C, R, T, TAP } from "@/theme";
import { Press } from "./Motion";

export function Button({
  label,
  onPress,
  kind = "accent",
  small,
  disabled,
  busy,
  busyLabel,
  a11y,
  icon,
  style,
}: {
  label: string;
  onPress(): void;
  /** `line` is the accent as an outline: a main action that isn't the usual one. */
  kind?: "accent" | "plain" | "line";
  /** One among other things, at TAP tall. */
  small?: boolean;
  disabled?: boolean;
  busy?: boolean;
  /** Beside the spinner. */
  busyLabel?: string;
  a11y?: string;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const off = !!disabled && !busy;
  const ink = off ? C.faint : kind === "accent" ? C.accentInk : kind === "line" ? C.accent : C.text;
  return (
    <Press
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? (busy && busyLabel ? busyLabel : label)}
      accessibilityState={{ disabled: !!disabled || !!busy, busy: !!busy }}
      style={[styles.btn, small && styles.small, styles[kind], off && styles.off, style]}
    >
      {busy ? <ActivityIndicator color={ink} /> : icon}
      {busy && !busyLabel ? null : (
        <Text style={[styles.text, small && styles.smallText, { color: ink }]} numberOfLines={1}>
          {busy ? busyLabel : label}
        </Text>
      )}
    </Press>
  );
}

const styles = StyleSheet.create({
  btn: { minHeight: 50, paddingHorizontal: 24, borderRadius: R.pill, flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  small: { minHeight: TAP, paddingHorizontal: 18 },
  accent: { backgroundColor: C.accent },
  plain: { backgroundColor: C.raised },
  line: { borderWidth: 1.5, borderColor: C.accent },
  off: { backgroundColor: C.raised, borderWidth: 0 },
  text: { fontSize: T.title, fontWeight: "600", flexShrink: 1 },
  smallText: { fontSize: T.label },
});
