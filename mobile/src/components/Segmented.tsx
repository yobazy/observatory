// iOS's segmented control, drawn: two or three choices side by side.
import { Pressable, StyleSheet, Text, View } from "react-native";
import { haptic } from "@/lib/haptics";
import { C } from "@/theme";

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange(v: T): void }) {
  return (
    <View style={styles.wrap} accessibilityRole="tablist">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => {
              if (on) return;
              haptic.tap();
              onChange(o.id);
            }}
            style={[styles.seg, on && styles.on]}
          >
            <Text style={[styles.label, on && { color: C.text, fontWeight: "600" }]} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", backgroundColor: C.panel, borderRadius: 9, padding: 2 },
  seg: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 6, borderRadius: 7 },
  on: { backgroundColor: C.raised },
  label: { color: C.muted, fontSize: 14 },
});
