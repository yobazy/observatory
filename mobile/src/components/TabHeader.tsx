// A tab's own header: its title, large, as iOS draws a top-level screen's,
// under the status bar.
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { C, T } from "@/theme";

export function TabHeader({ title, right, children }: { title: string; right?: ReactNode; children?: ReactNode }) {
  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Text style={styles.title} accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={1.3}>
          {title}
        </Text>
        {right}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: 8, paddingBottom: 4, gap: 8 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  title: { color: C.text, fontSize: T.large, fontWeight: "700", letterSpacing: 0.2, paddingHorizontal: 4, flexShrink: 0 },
});
