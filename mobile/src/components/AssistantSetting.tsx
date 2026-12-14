// Settings › Assistant (S97): where the assistant lives, or Off. One row per
// machine whose serve knows the assistant, and Off; a tap turns it on there
// and off on every other machine (assistant.ts), so only one keeps it. The
// row says what its serve is doing with it now. Calm-down round 1: only
// the chosen row has a line under it. Round 2: rows as the rest of
// Settings', a machine's tile and a ✓; for Settings' App-style card.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useApp } from "@/nebula/store";
import { setAssistantHome, useAssistant } from "@/nebula/assistant";
import { toast } from "@/nebula/toast";
import { IconLine, IconRow } from "./SettingRows";
import { TINT } from "./icons";
import { C, LH, T } from "@/theme";

export function AssistantSetting() {
  const hosts = useApp((s) => s.hosts);
  const { at, home, statuses } = useAssistant();
  const [busy, setBusy] = useState(false);
  const known = hosts.filter((h) => statuses[h.id]);
  if (!known.length)
    return <Text style={styles.none}>{hosts.some((h) => statuses[h.id] === undefined) ? "Reading your machines…" : "Needs this version's `observatory serve` on the machine it lives on."}</Text>;
  const pick = async (hostId: string | null) => {
    if (busy || (hostId ?? null) === (home?.hostId ?? null)) return;
    setBusy(true);
    const failed = await setAssistantHome(hostId);
    setBusy(false);
    const name = known.find((h) => h.id === hostId)?.name;
    toast(failed.length ? `Couldn't reach ${failed.join(" and ")}: it may run there too until it's reached` : name ? `The assistant lives on ${name} now` : "The assistant is off");
  };
  const rows = [...known.map((h) => ({ id: h.id as string | null, label: h.name })), { id: null, label: "Off" }];
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Where the assistant lives">
      {rows.map((r, i) => {
        const on = (r.id ?? null) === (home?.hostId ?? null);
        const st = r.id ? statuses[r.id] : null;
        // Only the chosen one says how it's doing; the ✓ says which.
        const sub = r.id && on ? (at && at.hostId === r.id ? "Answering" : (st?.why ?? "Starting")) : null;
        return (
          <View key={r.id ?? "off"}>
            {i > 0 && <IconLine />}
            <IconRow
              icon={r.id ? "machine" : "bubble"}
              tint={r.id ? (on ? TINT.blue : TINT.grey) : TINT.grey}
              label={r.label}
              sub={sub}
              checked={on}
              disabled={busy}
              onPress={() => void pick(r.id)}
              a11y={`${r.label}${sub ? `. ${sub}` : ""}`}
              right={<Text style={[styles.check, !on && { opacity: 0 }]}>✓</Text>}
            />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  check: { color: C.accent, fontSize: T.title, fontWeight: "700", width: 18, textAlign: "center" },
  none: { color: C.faint, fontSize: T.small, lineHeight: LH.small, padding: 16 },
});
