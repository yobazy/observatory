// A one-line row of a form, as iOS settings draw it: what it is on the
// left, what's picked on the right, a chevron; a tap opens its choices
// under it (one row open at a time is the form's to keep). Options are
// rows with a check on the one picked.
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { haptic } from "@/lib/haptics";
import { C, R, T, TAP } from "@/theme";

export function PickGroup({ children }: { children: ReactNode }) {
  return <View style={styles.group}>{children}</View>;
}

export function PickRow({
  label,
  value,
  icon,
  open,
  onPress,
  first,
  children,
}: {
  label: string;
  value: string;
  /** Beside the value (a project's icon). */
  icon?: ReactNode;
  open: boolean;
  /** Absent when there's nothing else to pick. */
  onPress?: () => void;
  first?: boolean;
  children?: ReactNode;
}) {
  return (
    <View style={!first && styles.sep}>
      <Pressable
        disabled={!onPress}
        onPress={() => {
          haptic.tap();
          onPress?.();
        }}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${value}`}
        accessibilityState={{ expanded: open, disabled: !onPress }}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.press }]}
      >
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.value} numberOfLines={1}>
          {value}
        </Text>
        {icon}
        {onPress ? <Text style={styles.chev}>{open ? "⌃" : "›"}</Text> : null}
      </Pressable>
      {open ? <View style={styles.open}>{children}</View> : null}
    </View>
  );
}

export function Option({
  label,
  detail,
  icon,
  on,
  disabled,
  accent,
  onPress,
}: {
  label: string;
  detail?: string;
  /** Before the label (a project's icon). */
  icon?: ReactNode;
  on?: boolean;
  disabled?: boolean;
  /** An action rather than a value (Set up on…). */
  accent?: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityState={{ selected: !!on, disabled: !!disabled }}
      style={({ pressed }) => [styles.option, pressed && { backgroundColor: C.press }, disabled && { opacity: 0.45 }]}
    >
      <Text style={styles.check}>{on ? "✓" : ""}</Text>
      {icon ? <View style={styles.icon}>{icon}</View> : null}
      <View style={{ flex: 1 }}>
        <Text style={[styles.optLabel, accent && { color: C.accent }]} numberOfLines={1}>
          {label}
        </Text>
        {detail ? (
          <Text style={styles.optDetail} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  group: { backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  sep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  row: { flexDirection: "row", alignItems: "center", minHeight: 48, paddingHorizontal: 14, gap: 10 },
  label: { color: C.text, fontSize: 16 },
  value: { flex: 1, color: C.muted, fontSize: 16, textAlign: "right" },
  chev: { color: C.faint, fontSize: T.chevron, width: 14, textAlign: "center" },
  open: { backgroundColor: C.night, paddingVertical: 4 },
  option: { flexDirection: "row", alignItems: "center", minHeight: TAP, paddingRight: 14, paddingVertical: 6 },
  check: { color: C.accent, fontSize: 16, width: 36, textAlign: "center" },
  icon: { marginRight: 10 },
  optLabel: { color: C.text, fontSize: 16 },
  optDetail: { color: C.faint, fontSize: 13, marginTop: 1 },
});
