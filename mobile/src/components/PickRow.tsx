// A one-line row of a form, as iOS settings draw it: what it is on the
// left, what's picked on the right, a chevron; a tap opens its choices
// under it (one row open at a time is the form's to keep). Options are
// rows with a check on the one picked.
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { haptic } from "@/lib/haptics";
import { C, R, T, TAP } from "@/theme";
import { Chevron } from "@/components/icons/Chevron";
import { Glyph } from "@/components/icons";
import { EDGE } from "@/lib/edge";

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
        {onPress ? <Chevron open={open} size={13} /> : null}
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
      <View style={styles.check}>{on ? <Glyph id="check" color={C.accent} size={15} /> : null}</View>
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
  group: { ...EDGE, backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  sep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  row: { flexDirection: "row", alignItems: "center", minHeight: 48, paddingHorizontal: 14, gap: 10 },
  label: { color: C.text, fontSize: T.body },
  value: { flex: 1, color: C.muted, fontSize: T.body, textAlign: "right" },
  open: { backgroundColor: C.night, paddingVertical: 4 },
  option: { flexDirection: "row", alignItems: "center", minHeight: TAP, paddingRight: 14, paddingVertical: 6 },
  check: { width: 36, alignItems: "center" },
  icon: { marginRight: 10 },
  optLabel: { color: C.text, fontSize: T.body },
  optDetail: { color: C.faint, fontSize: T.note, marginTop: 1 },
});
