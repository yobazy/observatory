// A bottom sheet of actions, as the web phone's Sheet.tsx: a grabber, rows
// big enough for a thumb in rounded groups, anything destructive in red at
// the bottom, and Cancel. A tap above it or Cancel closes it.
import type { ReactNode } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { C, R } from "@/theme";
import { haptic } from "@/lib/haptics";

export interface SheetAction {
  label: string;
  detail?: string;
  destructive?: boolean;
  onPress(): void;
}

export function Sheet({
  open,
  title,
  groups,
  onClose,
  children,
}: {
  open: boolean;
  title?: string;
  groups?: SheetAction[][];
  onClose(): void;
  children?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]} accessibilityViewIsModal>
        <View style={styles.grabber} />
        {title ? (
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
        ) : null}
        {children}
        {groups
          ?.filter((g) => g.length)
          .map((g, i) => (
            <View key={i} style={styles.group}>
              {g.map((a, j) => (
                <Pressable
                  key={a.label}
                  accessibilityRole="button"
                  onPress={() => {
                    haptic.tap();
                    onClose();
                    a.onPress();
                  }}
                  style={({ pressed }) => [styles.row, j > 0 && styles.rowLine, pressed && { backgroundColor: C.press }]}
                >
                  <Text style={[styles.label, a.destructive && { color: C.error }]}>{a.label}</Text>
                  {a.detail ? <Text style={styles.detail}>{a.detail}</Text> : null}
                </Pressable>
              ))}
            </View>
          ))}
        {groups && (
          <Pressable onPress={onClose} style={({ pressed }) => [styles.group, styles.row, styles.cancel, pressed && { backgroundColor: C.press }]}>
            <Text style={[styles.label, { fontWeight: "600" }]}>Cancel</Text>
          </Pressable>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: C.scrim },
  sheet: {
    backgroundColor: C.panel,
    borderTopLeftRadius: R.sheet,
    borderTopRightRadius: R.sheet,
    paddingHorizontal: 12,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  grabber: { alignSelf: "center", width: 38, height: 5, borderRadius: 3, backgroundColor: C.raised, marginBottom: 10 },
  title: { color: C.muted, fontSize: 13, textAlign: "center", marginBottom: 10, fontWeight: "600" },
  group: { backgroundColor: C.raised, borderRadius: R.card, overflow: "hidden", marginBottom: 10 },
  row: { minHeight: 52, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  label: { color: C.text, fontSize: 17 },
  detail: { color: C.faint, fontSize: 15 },
  cancel: { justifyContent: "center" },
});
