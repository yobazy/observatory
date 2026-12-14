// A row on the Tasks tab (S96): a thread as a task, with its project's mark,
// its name, the machine when its project is on more than one, how long it's
// been where it is, and one line of where it stands (taskView.ts); a word
// for why where the section alone doesn't say it. And Up next's idea, with
// its score, its project and Start.
import { memo, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { relativeTime } from "@shared/nebula/age";
import { round1 } from "@shared/nebula/rice";
import type { NextIdea, Task } from "@shared/nebula/taskStates";
import { statusWord } from "@/nebula/home";
import { taskLine, WHY_WORD, type LineParts } from "@/nebula/taskView";
import { useThreadHealth } from "@/nebula/health";
import { useSendMark } from "@/nebula/outbox";
import { StatusDot } from "./StatusDot";
import { RowMeter } from "./Health";
import { Press } from "./Motion";
import { C, LH, R, T, TAP } from "@/theme";

/** The line's colour: what needs you is loud, a limit amber, the rest muted. */
function lineColor(t: Task): string {
  if (t.why === "decide" || t.why === "prompt") return C.waiting;
  if (t.why === "limit") return C.amber;
  return C.muted;
}

export const TaskRow = memo(function TaskRow({
  task,
  parts,
  mark,
  machine,
  now,
  onPress,
  onLongPress,
}: {
  task: Task;
  /** What its line is told from, but the usage limit's card, read here. */
  parts: Omit<LineParts, "limit" | "now">;
  /** Its project's icon. */
  mark?: ReactNode;
  /** The machine's name, when its project is on more than one. */
  machine?: string;
  now: number;
  onPress(): void;
  onLongPress?(): void;
}) {
  const { agent } = task;
  const sending = useSendMark(task.hostId, agent.id);
  // A usage limit's card (S85) says when it goes on.
  const limit = useThreadHealth(task.hostId, task.why === "limit" ? agent.id : undefined)?.continue;
  const line = taskLine(task, { ...parts, limit, now });
  const word = WHY_WORD[task.why];
  const project = task.project?.name;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={`${agent.name}${project ? `, ${project}` : ""}${machine ? ` on ${machine}` : ""}, ${word ?? statusWord(agent.status)}: ${line}. ${relativeTime(task.since, now)}`}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.press }]}
    >
      <View style={styles.lead}>{mark ?? <StatusDot status={agent.status} />}</View>
      <View style={styles.body}>
        <View style={styles.top}>
          {mark ? <StatusDot status={agent.status} size={6} /> : null}
          <Text style={[styles.name, agent.unseen && styles.unseen]} numberOfLines={1}>
            {agent.name}
          </Text>
          {machine ? (
            <Text style={styles.machine} numberOfLines={1}>
              {machine}
            </Text>
          ) : null}
          {sending ? <Text style={[styles.sending, sending === "failed" && { color: C.error }]}>{sending === "failed" ? "Not sent" : "↑ Sending"}</Text> : null}
          <RowMeter hostId={task.hostId} agentId={agent.id} />
          <Text style={styles.age}>{relativeTime(task.since, now)}</Text>
        </View>
        <Text style={styles.line} numberOfLines={2}>
          {word && task.state !== "working" ? <Text style={[styles.word, { color: lineColor(task) === C.muted ? C.faint : lineColor(task) }]}>{word} · </Text> : null}
          <Text style={{ color: lineColor(task) }}>{line}</Text>
        </Text>
        {project ? (
          <Text style={styles.where} numberOfLines={1}>
            {[project, task.worktree && !task.worktree.is_main ? task.worktree.branch : null].filter(Boolean).join(" · ")}
          </Text>
        ) : null}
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
            <Text style={styles.machine} numberOfLines={1}>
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
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 11, paddingRight: 14, paddingLeft: 10, minHeight: 60, gap: 2 },
  lead: { width: 34, alignItems: "center", alignSelf: "flex-start", paddingTop: 2 },
  body: { flex: 1, gap: 3 },
  top: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { color: C.text, fontSize: T.body, fontWeight: "500", flexShrink: 1, marginRight: "auto" },
  unseen: { fontWeight: "700" },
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
  },
  sending: { color: C.accent, fontSize: T.caption, fontWeight: "600" },
  age: { color: C.faint, fontSize: T.note, fontVariant: ["tabular-nums"] },
  line: { fontSize: T.small, lineHeight: LH.small, color: C.muted },
  word: { fontWeight: "700" },
  where: { color: C.faint, fontSize: T.note, flexShrink: 1 },
  score: { color: C.accent, fontSize: T.label, fontWeight: "700", fontVariant: ["tabular-nums"] },
  idea: { color: C.text, fontSize: T.body, lineHeight: LH.body },
  start: { minHeight: TAP, minWidth: 64, paddingHorizontal: 14, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center", marginLeft: 8 },
  startText: { color: C.accentInk, fontSize: T.label, fontWeight: "700" },
});
