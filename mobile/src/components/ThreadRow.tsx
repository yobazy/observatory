// A thread in a list: its mark, its name, where it runs (and on which
// machine, when that needs saying) and what it was last asked, how long it's
// been as it is, and why it needs you when it does. S84: a small mark while
// a message you sent it is on its way, or didn't go. S85: a short bar once
// its context is 80% used. Calm-down round 1: why it needs you is one
// muted line in place of what it was last asked (its dot is the loud part).
import { AgentModel, useAgentModel } from "./AgentModel";
import { stageLine, type OfItem } from "@shared/nebula/hostItems";
import { memo, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { withoutAddedLine } from "@shared/nebula/addedLines";
import { relativeTime } from "@shared/nebula/age";
import { useTreeNames } from "@/nebula/copies";
import type { ThreadRow as Row } from "@/nebula/home";
import { STANDING_WORD } from "@shared/nebula/standing";
import { useLoudest, useThreadWord } from "@/nebula/threadState";
import { ThreadMark } from "./ThreadMark";
import { useSendMark } from "@/nebula/outbox";
import { readAhead } from "@/nebula/useTranscript";
import { NATIVE_HOLD } from "@/lib/hold";
import { rowActions, type RowSwipes } from "@/nebula/rowSwipes";
import { RowMeter } from "./Health";
import { PRESS_DELAY } from "@/lib/motion";
import { C, LH, SMALL, STANDING_COLOR, T } from "@/theme";

export const ThreadRow = memo(function ThreadRow({
  row,
  why,
  of,
  showProject,
  machine,
  mark,
  hostId,
  now,
  onPress,
  onLongPress,
  swipes,
}: {
  /** Its machine, for a message on its way to it (S84). */
  hostId?: string;
  /** The project's icon, before where it is. */
  mark?: ReactNode;
  row: Row;
  /** For how long it's been as it is. */
  now: number;
  why?: string;
  /** The piece of work it's of (S161): where that stands is its second line. */
  of?: OfItem;
  showProject?: boolean;
  /** The machine's name, to mark the row with. */
  machine?: string;
  onPress(): void;
  /** What holding it opens; iOS's own menu is round the row (ThreadHold.tsx), and only VoiceOver asks here. */
  onLongPress?(): void;
  /** For VoiceOver, which can't swipe it. */
  swipes?: RowSwipes;
}) {
  const { agent, project, worktree } = row;
  const model = useAgentModel(hostId, agent);
  // Its question or its limit goes before where its work stands, whichever of its threads has it.
  const loud = useLoudest(hostId, of?.members ?? [agent]);
  const word = useThreadWord(hostId ?? "", agent);
  const review = !!of && !!loud && loud.thread.id !== of.lead.id;
  const says = loud ? `${STANDING_WORD[loud.standing]}${review ? " · its review" : ""}` : null;
  const stage = !review && of?.stage ? stageLine(of.stage) : null;
  const sending = useSendMark(hostId, agent.id);
  const delivery = sending === "failed" ? "Not sent" : sending === "held" ? "Queued" : sending ? "Sending" : "";
  const last = why ? null : withoutAddedLine((agent.recent_prompts[agent.recent_prompts.length - 1]?.text ?? "").replace(/\s+/g, " ").trim());
  const nameOf = useTreeNames();
  const where = [showProject ? project?.name : null, worktree && !worktree.is_main ? nameOf(hostId, worktree) : null].filter(Boolean).join(" · ");
  const after = stage ?? (says ? where || last : null);
  return (
    <Pressable
      onPressIn={() => hostId && readAhead(hostId, agent)}
      onPress={onPress}
      onLongPress={NATIVE_HOLD ? undefined : onLongPress}
      delayLongPress={350}
      unstable_pressDelay={PRESS_DELAY}
      accessibilityRole="button"
      accessibilityLabel={`${agent.name}, ${model}${machine ? ` on ${machine}` : ""}, ${says ?? word}${delivery ? `, ${delivery}` : ""}${stage ? `: ${stage}` : why ? `: ${why}` : ""}`}
      {...rowActions(swipes, onLongPress)}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.press }]}
    >
      <View style={styles.dot}>
        <ThreadMark hostId={hostId} agent={loud?.thread ?? agent} />
      </View>
      <View style={styles.body}>
        <View style={styles.top}>
          <Text style={[styles.name, (agent.unseen || loud?.standing === "needs") && styles.unseen]} numberOfLines={2}>
            {agent.name}
          </Text>
          <RowMeter hostId={hostId} agentId={agent.id} />
          {machine ? (
            <Text style={styles.machine} numberOfLines={1} maxFontSizeMultiplier={SMALL}>
              {machine}
            </Text>
          ) : null}
          {delivery ? (
            <Text style={[styles.sending, sending === "failed" && { color: C.error }]} maxFontSizeMultiplier={SMALL}>
              {delivery}
            </Text>
          ) : null}
          <Text style={styles.age} maxFontSizeMultiplier={SMALL}>
            {relativeTime(agent.status_changed_at, now)}
          </Text>
        </View>
        <AgentModel words={model} />
        {why ? (
          <Text style={styles.why} numberOfLines={1}>
            {why}
          </Text>
        ) : null}
        {says || stage ? (
          <Text style={styles.why} numberOfLines={1}>
            {says ? <Text style={{ color: STANDING_COLOR[loud!.standing], fontWeight: "600" }}>{says}</Text> : null}
            {says && after ? ` · ${after}` : after}
          </Text>
        ) : where || last ? (
          <View style={styles.subRow}>
            {mark}
            <Text style={styles.sub} numberOfLines={1}>
              {where ? <Text style={styles.where}>{where}</Text> : null}
              {where && last ? "  " : ""}
              {last}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: "row", paddingVertical: 11, paddingRight: 16, paddingLeft: 8, minHeight: 56 },
  dot: { width: 30, alignItems: "center", paddingTop: 1 },
  body: { flex: 1, gap: 3 },
  top: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { color: C.text, fontSize: T.body, fontWeight: "400", flexShrink: 1, marginRight: "auto" },
  machine: {
    color: C.muted,
    fontSize: T.tiny,
    fontWeight: "600",
    backgroundColor: C.raised,
    borderRadius: 6,
    overflow: "hidden",
    paddingHorizontal: 6,
    paddingVertical: 1,
    maxWidth: 110,
    flexShrink: 0,
  },
  unseen: { fontWeight: "600" },
  sending: { color: C.link, fontSize: T.caption, fontWeight: "600" },
  age: { color: C.faint, fontSize: T.note, fontVariant: ["tabular-nums"] },
  why: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  subRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  sub: { color: C.muted, fontSize: T.small, flexShrink: 1 },
  where: { color: C.faint },
});
