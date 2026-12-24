// Which project or machine a list shows (calm-down round 1): one small
// button by the title saying what's shown ("Everywhere", or the project or
// machine), opening a sheet of them with their counts. It holds what the
// row of chips held on Tasks, one tap away.
import { useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import type { Facet, Filter } from "@/nebula/decisionView";
import { Sheet } from "./Sheet";
import { haptic } from "@/lib/haptics";
import { C, R, T } from "@/theme";

export function WhereFilter({ machines, projects, live, onPick }: { machines: Facet[]; projects: Facet[]; live: Filter; onPick(kind: "project" | "machine", key: string | null): void }) {
  const [open, setOpen] = useState(false);
  if (!machines.length && !projects.length) return null;
  const words = [live.hostId ? machines.find((m) => m.key === live.hostId)?.label : null, live.project ? projects.find((p) => p.key === live.project)?.label : null].filter(Boolean).join(" · ");
  const tick = (on: boolean, n: number) => `${n}${on ? "  ✓" : ""}`;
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
        <Text style={[styles.text, words && styles.textOn]} numberOfLines={1}>
          {words || "Everywhere"} ▾
        </Text>
      </Pressable>
      <Sheet
        open={open}
        title="Show"
        onClose={() => setOpen(false)}
        groups={[
          [{ label: "Everywhere", detail: words ? undefined : "✓", onPress: () => onPick("project", null) }],
          ...(machines.length ? [machines.map((m) => ({ label: m.label, detail: tick(live.hostId === m.key, m.count), onPress: () => onPick("machine", m.key) }))] : []),
          ...(projects.length ? [projects.map((p) => ({ label: p.label, detail: tick(live.project === p.key, p.count), onPress: () => onPick("project", p.key) }))] : []),
        ]}
      />
    </>
  );
}

const styles = StyleSheet.create({
  btn: { maxWidth: 200, paddingHorizontal: 12, paddingVertical: 6, borderRadius: R.pill, backgroundColor: C.raised },
  btnOn: { backgroundColor: C.accent },
  text: { color: C.muted, fontSize: T.small, fontWeight: "600" },
  textOn: { color: C.accentInk },
});
