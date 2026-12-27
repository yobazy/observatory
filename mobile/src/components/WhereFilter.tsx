// Which project or machine a list shows (calm-down round 1): one small
// button by the title saying what's shown ("Everywhere", or the project or
// machine), opening a sheet of them with their counts. It holds what the
// row of chips held on Tasks, one tap away.
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Facet, Filter } from "@/nebula/decisionView";
import { Sheet } from "./Sheet";
import { haptic } from "@/lib/haptics";
import { C, R, T } from "@/theme";
import { Glyph } from "@/components/icons";

export function WhereFilter({ machines, projects, live, onPick }: { machines: Facet[]; projects: Facet[]; live: Filter; onPick(kind: "project" | "machine", key: string | null): void }) {
  const [open, setOpen] = useState(false);
  if (!machines.length && !projects.length) return null;
  const words = [live.hostId ? machines.find((m) => m.key === live.hostId)?.label : null, live.project ? projects.find((p) => p.key === live.project)?.label : null].filter(Boolean).join(" · ");
  return (
    <>
      <Pressable
        onPress={() => {
          haptic.tap();
          setOpen(true);
        }}
        hitSlop={8}
        style={({ pressed }) => [styles.btn, words && styles.btnOn, pressed && { opacity: 0.7 }]}
        accessibilityRole="button"
        accessibilityLabel={`Showing ${words || "every project and machine"}. Change`}
      >
        <Text style={[styles.text, words && styles.textOn]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
          {words || "Everywhere"}
        </Text>
        <View style={styles.down}>
          <Glyph id="right" color={words ? C.accentInk : C.muted} size={11} />
        </View>
      </Pressable>
      <Sheet
        open={open}
        title="Show"
        onClose={() => setOpen(false)}
        groups={[
          [{ label: "Everywhere", on: !words, onPress: () => onPick("project", null) }],
          ...(machines.length ? [machines.map((m) => ({ label: m.label, detail: String(m.count), on: live.hostId === m.key, onPress: () => onPick("machine", m.key) }))] : []),
          ...(projects.length ? [projects.map((p) => ({ label: p.label, detail: String(p.count), on: live.project === p.key, onPress: () => onPick("project", p.key) }))] : []),
        ]}
      />
    </>
  );
}

const styles = StyleSheet.create({
  down: { transform: [{ rotate: "90deg" }] },
  btn: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: 200, paddingHorizontal: 14, minHeight: 36, borderRadius: R.pill, backgroundColor: C.raised },
  btnOn: { backgroundColor: C.accent },
  text: { flexShrink: 1, color: C.muted, fontSize: T.small, fontWeight: "600" },
  textOn: { color: C.accentInk },
});
