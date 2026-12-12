// Settings › App › Workflow metrics (S79): on or off, and the paired machine
// they go to (the first by default), with how many wait to be sent.
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useApp } from "@/nebula/store";
import { metricsHost, setMetricsPrefs, useMetricsPrefs } from "@/metrics/phone";
import { Sheet } from "./Sheet";
import { haptic } from "@/lib/haptics";
import { C, R } from "@/theme";

export function MetricsSetting() {
  const m = useMetricsPrefs();
  const hosts = useApp((s) => s.hosts);
  const [picking, setPicking] = useState(false);
  const to = hosts.find((h) => h.id === metricsHost());
  return (
    <View>
      <View style={styles.group}>
        <View style={[styles.row, styles.split]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.plain}>Workflow metrics</Text>
            <Text style={styles.sub}>Which screens you use, what you start and answer, and errors by kind. Never what you type or read.</Text>
          </View>
          <Pressable
            onPress={() => {
              haptic.tap();
              setMetricsPrefs({ on: !m.on });
            }}
            accessibilityRole="switch"
            accessibilityState={{ checked: m.on }}
            accessibilityLabel="Workflow metrics"
            style={[styles.switch, m.on && styles.switchOn]}
          >
            <View style={[styles.knob, m.on && styles.knobOn]} />
          </Pressable>
        </View>
        {m.on && hosts.length > 0 ? (
          <>
            <View style={styles.line} />
            <Pressable
              onPress={() => setPicking(true)}
              accessibilityRole="button"
              accessibilityLabel={`Metrics sent to ${to?.name ?? "no machine"}`}
              style={({ pressed }) => [styles.row, styles.split, pressed && { backgroundColor: C.press }]}
            >
              <Text style={styles.plain}>Sent to</Text>
              <Text style={styles.value}>{to?.name ?? "–"} ›</Text>
            </Pressable>
          </>
        ) : null}
      </View>
      <Text style={styles.hint}>
        {m.on
          ? `Kept only on ${to?.name ?? "your machine"}, for its Metrics view and \`observatory metrics\`.${m.waiting ? ` ${m.waiting} waiting to be sent.` : ""}`
          : "Off: nothing is noted or sent."}
      </Text>
      <Sheet
        open={picking}
        title="Send metrics to"
        onClose={() => setPicking(false)}
        groups={[
          hosts.map((h) => ({
            label: h.name,
            detail: h.id === to?.id ? "✓" : undefined,
            onPress: () => setMetricsPrefs({ to: h.id }),
          })),
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  group: { backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  row: { minHeight: 52, paddingHorizontal: 16, paddingVertical: 10 },
  split: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  plain: { color: C.text, fontSize: 17 },
  sub: { color: C.faint, fontSize: 13, marginTop: 2 },
  value: { color: C.muted, fontSize: 15 },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 16 },
  switch: { width: 50, height: 30, borderRadius: 15, backgroundColor: C.raised, padding: 3, justifyContent: "center" },
  switchOn: { backgroundColor: C.done },
  knob: { width: 24, height: 24, borderRadius: 12, backgroundColor: C.text },
  knobOn: { alignSelf: "flex-end" },
  hint: { color: C.faint, fontSize: 13, marginTop: 8, paddingHorizontal: 4 },
});
