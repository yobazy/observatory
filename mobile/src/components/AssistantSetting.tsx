// Settings › Assistant (S97): where the assistant lives, or Off. One row per
// machine whose serve knows the assistant, and Off; a tap turns it on there
// and off on every other machine (assistant.ts), so only one keeps it. The
// row says what its serve is doing with it now. Calm-down round 1: only
// the chosen row has a line under it.
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useApp } from "@/nebula/store";
import { setAssistantHome, useAssistant } from "@/nebula/assistant";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { C, LH, R, T, TAP } from "@/theme";

export function AssistantSetting() {
  const hosts = useApp((s) => s.hosts);
  const { at, home, statuses } = useAssistant();
  const [busy, setBusy] = useState(false);
  const known = hosts.filter((h) => statuses[h.id]);
  if (!known.length)
    return (
      <View style={styles.group}>
        <Text style={styles.none}>{hosts.some((h) => statuses[h.id] === undefined) ? "Reading your machines…" : "Needs this version's `observatory serve` on the machine it lives on."}</Text>
      </View>
    );
  const pick = async (hostId: string | null) => {
    if (busy || (hostId ?? null) === (home?.hostId ?? null)) return;
    haptic.tap();
    setBusy(true);
    const failed = await setAssistantHome(hostId);
    setBusy(false);
    const name = known.find((h) => h.id === hostId)?.name;
    toast(failed.length ? `Couldn't reach ${failed.join(" and ")}: it may run there too until it's reached` : name ? `The assistant lives on ${name} now` : "The assistant is off");
  };
  const rows = [...known.map((h) => ({ id: h.id as string | null, label: h.name })), { id: null, label: "Off" }];
  return (
    <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel="Where the assistant lives">
      {rows.map((r, i) => {
        const on = (r.id ?? null) === (home?.hostId ?? null);
        const st = r.id ? statuses[r.id] : null;
        // Only the chosen one says how it's doing; the ✓ says which.
        const sub = r.id && on ? (at && at.hostId === r.id ? "Answering" : (st?.why ?? "Starting")) : null;
        return (
          <View key={r.id ?? "off"}>
            {i > 0 && <View style={styles.line} />}
            <Pressable
              onPress={() => void pick(r.id)}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.press }]}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, busy }}
              accessibilityLabel={`${r.label}${sub ? `. ${sub}` : ""}`}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{r.label}</Text>
                {sub ? (
                  <Text style={styles.sub} numberOfLines={2}>
                    {sub}
                  </Text>
                ) : null}
              </View>
              <Text style={[styles.check, !on && { opacity: 0 }]}>✓</Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10, minHeight: TAP + 8 },
  name: { color: C.text, fontSize: T.title },
  sub: { color: C.faint, fontSize: T.note, lineHeight: LH.note, marginTop: 2 },
  check: { color: C.accent, fontSize: T.title, fontWeight: "700" },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 16 },
  none: { color: C.faint, fontSize: T.small, lineHeight: LH.small, padding: 16 },
});
