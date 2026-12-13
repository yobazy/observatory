// Settings › App › Celebrations (S82), beside Workflow metrics: the rare
// moments of joy (All clear, a merged task, a machine paired) on or off. On
// by default. Reduce Motion, in iOS's settings, stills every motion either way.
import { Pressable, StyleSheet, Text, View } from "react-native";
import { setCelebrations, useCelebrations } from "@/lib/motion";
import { haptic } from "@/lib/haptics";
import { C, R } from "@/theme";

export function CelebrationsSetting() {
  const on = useCelebrations();
  return (
    <View>
      <View style={styles.group}>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.plain}>Celebrations</Text>
            <Text style={styles.sub}>"All clear" when nothing needs you, sparks when a task merges or a machine pairs.</Text>
          </View>
          <Pressable
            onPress={() => {
              haptic.tap();
              setCelebrations(!on);
            }}
            accessibilityRole="switch"
            accessibilityState={{ checked: on }}
            accessibilityLabel="Celebrations"
            style={[styles.switch, on && styles.switchOn]}
          >
            <View style={[styles.knob, on && styles.knobOn]} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  row: { minHeight: 52, paddingHorizontal: 16, paddingVertical: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  plain: { color: C.text, fontSize: 17 },
  sub: { color: C.faint, fontSize: 13, marginTop: 2 },
  switch: { width: 50, height: 30, borderRadius: 15, backgroundColor: C.raised, padding: 3, justifyContent: "center" },
  switchOn: { backgroundColor: C.done },
  knob: { width: 24, height: 24, borderRadius: 12, backgroundColor: C.text },
  knobOn: { alignSelf: "flex-end" },
});
