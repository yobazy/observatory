// The threads a reply from the assistant or a lead names (threadMentions.ts),
// under it as small chips: each thread's dot, title and project (and its
// machine, when it isn't the chat's), and a tap opens it.
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { ThreadMention } from "@shared/nebula/threadMentions";
import { useThreadWord } from "@/nebula/threadState";
import { liveOf, useApp } from "@/nebula/store";
import { threadHref } from "@/nebula/routes";
import { haptic } from "@/lib/haptics";
import { MarkOf } from "./ThreadMark";
import { C, R, T, TAP } from "@/theme";

/** Beside the lead's face: its width and the gap after it (ChatParts.tsx). */
const INDENT = 30 + 8;
/** Small to look at; its reach goes halfway to the next row, TAP in all. */
const CHIP = 36;

export function ThreadChips({ threads }: { threads: readonly ThreadMention[] }) {
  return (
    <View style={styles.row}>
      {threads.map((t) => (
        <Chip key={`${t.hostId}/${t.agentId}`} t={t} />
      ))}
    </View>
  );
}

function Chip({ t }: { t: ThreadMention }) {
  const agent = useApp((s) => liveOf(s, t.hostId).world.agents[t.agentId]);
  const word = useThreadWord(t.hostId, agent ?? { id: t.agentId, status: t.status, status_changed_at: 0, archived: false });
  const where = [t.project, t.machine].filter(Boolean).join(" · ");
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        router.push(threadHref(t.hostId, t.agentId));
      }}
      accessibilityRole="link"
      hitSlop={{ top: (TAP - CHIP) / 2, bottom: (TAP - CHIP) / 2 }}
      accessibilityLabel={`Open ${t.title}${where ? `, in ${where}` : ""}: ${word}`}
      style={({ pressed }) => [styles.chip, pressed && { backgroundColor: C.raised }]}
    >
      <MarkOf hostId={t.hostId} id={t.agentId} size={13} />
      <Text style={styles.title} numberOfLines={1}>
        {t.title}
      </Text>
      {where ? (
        <Text style={styles.where} numberOfLines={1}>
          {where}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { marginLeft: INDENT, marginTop: -4, flexDirection: "row", flexWrap: "wrap", rowGap: TAP - CHIP, columnGap: 6, maxWidth: "88%" },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    minHeight: CHIP,
    maxWidth: "100%",
    paddingLeft: 4,
    paddingRight: 11,
    borderRadius: R.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    backgroundColor: C.night,
  },
  title: { color: C.text, fontSize: T.small, fontWeight: "600", flexShrink: 1 },
  where: { color: C.faint, fontSize: T.note, marginLeft: 4, flexShrink: 2 },
});
