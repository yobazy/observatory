// A row on the Tasks tab (S96): a thread as a task, with its project's mark,
// its name, the machine when its project is on more than one, how long it's
// been where it is, and one muted line of where it stands (taskView.ts).
// Calm-down round 1: a mark says why it's there (to decide, a prompt,
// unread, working, a limit; icons/), not a red word; one line, never red;
// no project line, since the project's mark says it. And Up next's idea,
// with its score, its project and Start.
import { AgentModel, useAgentModel } from "./AgentModel";
import { memo, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { relativeTime } from "@shared/nebula/age";
import { round1 } from "@shared/nebula/rice";
import type { OfItem } from "@shared/nebula/hostItems";
import type { NextIdea, Task } from "@shared/nebula/taskStates";
import { useStanding, useThreadWord } from "@/nebula/threadState";
import { taskLine, WHY_WORD, type LineParts } from "@/nebula/taskView";
import { useThreadHealth } from "@/nebula/health";
import { useSendMark } from "@/nebula/outbox";
import { readAhead } from "@/nebula/useTranscript";
import { NATIVE_HOLD } from "@/lib/hold";
import { rowActions, type RowSwipes } from "@/nebula/rowSwipes";
import { TaskGlyph } from "./icons";
import { RowMeter } from "./Health";
import { Press } from "./Motion";
import { PRESS_DELAY } from "@/lib/motion";
import { C, LH, R, SMALL, T, TAP } from "@/theme";

/** Why a row can't go on without you: as strong as an unread one. */
const BLOCKS: Partial<Record<Task["why"], boolean>> = { decide: true, prompt: true, ended: true };

export const TaskRow = memo(function TaskRow({
  task,
  parts,
  mark,
  machine,
  now,
  onPress,
  onLongPress,
  swipes,
}: {
  task: Task & { item?: OfItem };
  /** What its line is told from, but the usage limit's card, read here. */
  parts: Omit<LineParts, "limit" | "now">;
  /** Its project's icon. */
  mark?: ReactNode;
  /** The machine's name, when its project is on more than one. */
  machine?: string;
  now: number;
  onPress(): void;
  /** What holding it opens; iOS's own menu is round the row (ThreadHold.tsx), and only VoiceOver asks here. */
  onLongPress?(): void;
  /** For VoiceOver, which can't swipe it. */
  swipes?: RowSwipes;
}) {
  const { agent } = task;
  const model = useAgentModel(task.hostId, agent);
  const sending = useSendMark(task.hostId, agent.id);
  // Large text: a second line, so the preview says something before it's cut.
  const big = useWindowDimensions().fontScale >= 1.2;
  // A usage limit's card (S85) says when it goes on.
  const limit = useThreadHealth(task.hostId, task.why === "limit" ? agent.id : undefined)?.continue;
  const line = taskLine(task, { ...parts, limit, now });
  // A prompt in its terminal draws as one, whether or not Decisions lists it.
  // One that's a limit's own menu says the limit, as the thread's label does.
  const speaks = task.item?.shown ?? agent;
  const standing = useStanding(task.hostId, speaks);
  const rest = useThreadWord(task.hostId, speaks);
  const why = standing === "limit" ? "limit" : task.why === "decide" && parts.waiting?.prompt ? "prompt" : task.why;
  // VoiceOver says what the mark shows.
  const word = WHY_WORD[why];
  const project = task.project?.name;
  const glyph = <TaskGlyph why={why} status={agent.status} />;
  return (
    <Pressable
      onPressIn={() => readAhead(task.hostId, agent)}
      onPress={onPress}
      onLongPress={NATIVE_HOLD ? undefined : onLongPress}
      delayLongPress={350}
      unstable_pressDelay={PRESS_DELAY}
      accessibilityRole="button"
      accessibilityLabel={`${agent.name}, ${model}${project ? `, ${project}` : ""}${machine ? ` on ${machine}` : ""}, ${word ?? rest}: ${line}. ${relativeTime(task.since, now)}`}
      {...rowActions(swipes, onLongPress)}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.press }]}
    >
      <View style={styles.lead}>{mark ?? glyph}</View>
      <View style={styles.body}>
        <View style={styles.top}>
          {mark ? glyph : null}
          <Text style={[styles.name, (agent.unseen || BLOCKS[why]) && styles.unseen]} numberOfLines={big ? 2 : 1}>
            {agent.name}
          </Text>
          {machine ? (
            <Text style={styles.machine} numberOfLines={1} maxFontSizeMultiplier={SMALL}>
              {machine}
            </Text>
          ) : null}
          {sending ? <Text style={[styles.sending, sending === "failed" && { color: C.error }]} maxFontSizeMultiplier={SMALL}>{sending === "failed" ? "Not sent" : sending === "held" ? "Queued" : "Sending"}</Text> : null}
          <RowMeter hostId={task.hostId} agentId={agent.id} />
          <Text style={styles.age} maxFontSizeMultiplier={SMALL}>{relativeTime(task.since, now)}</Text>
        </View>
        <AgentModel words={model} />
        <Text style={styles.line} numberOfLines={big ? 2 : 1}>
          {line}
        </Text>
      </View>
    </Pressable>
  );
});

/** An idea to start: its score, its words, its project and machine, Start. */
export const IdeaRow = memo(function IdeaRow({ next, mark, machine, onStart }: { next: NextIdea; mark?: ReactNode; machine?: string; onStart(): void }) {
  const project = next.project?.name ?? (next.idea.project ? next.idea.project.split("/").pop() : "Unsorted");
  return (
    <View style={styles.row} accessible={false}>
      <View style={styles.lead}>
        <Text style={styles.score} accessibilityLabel={`Score ${round1(next.score.score)}`}>
          {round1(next.score.score)}
        </Text>
      </View>
      <View style={styles.body}>
        <Text style={styles.idea} numberOfLines={2}>
          {next.idea.text}
        </Text>
        <View style={styles.top}>
          {mark}
          <Text style={styles.where} numberOfLines={1}>
            {project}
          </Text>
          {machine ? (
            <Text style={styles.machine} numberOfLines={1} maxFontSizeMultiplier={SMALL}>
              {machine}
            </Text>
          ) : null}
        </View>
      </View>
      <Press onPress={onStart} style={styles.start} accessibilityRole="button" accessibilityLabel={`Start ${next.idea.text}`} hitSlop={6}>
        <Text style={styles.startText}>Start</Text>
      </Press>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 10, paddingRight: 14, paddingLeft: 10, minHeight: 60, gap: 4 },
  lead: { width: 34, alignItems: "center", alignSelf: "flex-start", paddingTop: 1 },
  body: { flex: 1, gap: 2 },
  top: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { color: C.text, fontSize: T.body, fontWeight: "400", flexShrink: 1, marginRight: "auto" },
  unseen: { fontWeight: "600" },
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
  sending: { color: C.link, fontSize: T.caption, fontWeight: "600" },
  age: { color: C.faint, fontSize: T.note, fontVariant: ["tabular-nums"] },
  line: { fontSize: T.small, lineHeight: LH.small, color: C.muted },
  where: { color: C.faint, fontSize: T.note, flexShrink: 1 },
  score: { color: C.link, fontSize: T.label, fontWeight: "700", fontVariant: ["tabular-nums"] },
  idea: { color: C.text, fontSize: T.body, lineHeight: LH.body },
  start: { minHeight: TAP, minWidth: 64, paddingHorizontal: 14, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center", marginLeft: 8 },
  startText: { color: C.accentInk, fontSize: T.label, fontWeight: "700" },
});
