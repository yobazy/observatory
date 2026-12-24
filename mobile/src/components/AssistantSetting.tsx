// Settings › Assistant (S97): where the assistant lives, or Off. One row per
// machine whose serve knows the assistant, and Off; a tap turns it on there
// and off on every other machine (assistant.ts), so only one keeps it. The
// row says what its serve is doing with it now. Calm-down round 1: only
// the chosen row has a line under it. Round 2: rows as the rest of
// Settings', a machine's tile and a ✓; for Settings' App-style card.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { online, useApp } from "@/nebula/store";
import { setAssistantHome, useAssistant } from "@/nebula/assistant";
import { homeLine, homeOf } from "@/nebula/assistantHome";
import { toast } from "@/nebula/toast";
import { namesOf, useAway } from "@/nebula/useAway";
import { IconLine, IconRow } from "./SettingRows";
import { TINT } from "./icons";
import { C, LH, T } from "@/theme";
import { Glyph } from "@/components/icons";

export function AssistantSetting() {
  const hosts = useApp((s) => s.hosts);
  const { at, statuses } = useAssistant();
  const upNow = useApp((s) => hosts.filter((h) => online(s, h.id)).map((h) => h.id).join(" ")).split(" ");
  const up = (id: string) => upNow.includes(id);
  const home = homeOf(hosts, statuses, up);
  const [busy, setBusy] = useState(false);
  const { away, noDaemon } = useAway();
  const unread = hosts.filter((h) => statuses[h.id] === undefined);
  const unreached = [...away, ...noDaemon].filter((h) => unread.includes(h));
  const known = hosts.filter((h) => statuses[h.id] || h === home);
  if (!known.length)
    return <Text style={styles.none}>{unread.length ? (unreached.length === unread.length ? `Can't reach ${namesOf(unreached.map((h) => h.name))} now.` : "Reading your machines…") : "Needs this version's `observatory serve` on the machine it lives on."}</Text>;
  const pick = async (hostId: string | null) => {
    if (busy || hostId === (home?.id ?? null)) return;
    setBusy(true);
    const { say } = await setAssistantHome(hostId);
    setBusy(false);
    toast(say);
  };
  const rows = [...known.map((h) => ({ id: h.id as string | null, label: h.name })), { id: null, label: "Off" }];
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Where the assistant lives">
      {rows.map((r, i) => {
        const on = r.id === (home?.id ?? null);
        // Only the chosen one says how it's doing; the ✓ says which.
        const line = r.id && on ? homeLine({ name: r.label, up: up(r.id), thread: at?.hostId === r.id ? at.agent : null, status: statuses[r.id] }) : null;
        return (
          <View key={r.id ?? "off"}>
            {i > 0 && <IconLine />}
            <IconRow
              icon={r.id ? "machine" : "bubble"}
              tint={r.id ? (on ? TINT.blue : TINT.grey) : TINT.grey}
              label={r.label}
              sub={line?.text}
              bad={line?.bad}
              checked={on}
              disabled={busy}
              onPress={() => void pick(r.id)}
              a11y={`${r.label}${line ? `. ${line.text}` : ""}`}
              right={<View style={!on && { opacity: 0 }}><Glyph id="check" color={C.accent} size={16} /></View>}
            />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  none: { color: C.faint, fontSize: T.small, lineHeight: LH.small, padding: 16 },
});
