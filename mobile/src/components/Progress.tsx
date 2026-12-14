// A thread's Progress strip (S96), over its conversation, folded by default:
// one row of where its work stands, its todo list done of all, the files
// its branch has changed, its PR and checks, and its context meter (S85).
// Unfolded, the todo list itself, the changes (they open), the PR (it
// opens on GitHub) with its failed checks named, and the context in
// tokens. Shown only when there's something to show. The PR is the thread
// screen's (it asks gh once per status change); the changes are read here
// once per status change too.
import { useEffect, useMemo, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { Agent, Worktree } from "@shared/nebula/types";
import type { Entry } from "@shared/nebula/transcript";
import { latestTodos, todosDone, type Todo } from "@shared/nebula/readerTodos";
import type { PullRequest } from "@shared/nebula/prFold";
import { prWord } from "@shared/nebula/stages";
import { contextDetail, contextLabel, contextLevel, leftPercent } from "@shared/nebula/sessionHealth";
import { loadChanges } from "@/nebula/changes";
import { useThreadHealth } from "@/nebula/health";
import { changesHref } from "@/nebula/routes";
import { layoutNext } from "@/lib/motion";
import { haptic } from "@/lib/haptics";
import { C, LH, R, T, TAP } from "@/theme";

type Files = { count: number; plus: number; minus: number; more: boolean };

/** A PR's checks as a colour: failing loud, running amber, passing green. */
const prColor = (pr: PullRequest) =>
  pr.state === "merged" ? C.done : pr.checks === "failing" || pr.conflicts || pr.review === "changes" ? C.error : pr.checks === "pending" ? C.amber : pr.checks === "passing" || pr.review === "approved" ? C.done : C.muted;

const TODO_MARK: Record<Todo["status"], string> = { completed: "✓", in_progress: "▸", pending: "○" };

export function Progress({ hostId, agent, worktree, entries, pr, up }: { hostId: string; agent: Agent; worktree: Worktree | undefined; entries: Entry[] | undefined; pr: PullRequest | null; up: boolean }) {
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<Files | null>(null);
  const context = useThreadHealth(hostId, agent.id)?.context ?? null;
  const todos = useMemo(() => (entries ? latestTodos(entries) : null), [entries]);

  // What its branch has changed (the checkout's, on the main one), again as its status moves.
  useEffect(() => {
    if (!worktree || !up) return;
    let live = true;
    loadChanges(hostId, worktree, "branch").then(
      (c) => live && setFiles({ count: c.files.length, plus: c.files.reduce((n, f) => n + f.insertions, 0), minus: c.files.reduce((n, f) => n + f.deletions, 0), more: c.truncated }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [hostId, worktree?.id, up, agent.status_changed_at]); // eslint-disable-line react-hooks/exhaustive-deps

  const done = todos ? todosDone(todos) : null;
  const filesWord = files && files.count ? `${files.count}${files.more ? "+" : ""} ${files.count === 1 ? "file" : "files"}` : null;
  const prLine = pr ? `#${pr.number} ${prWord(pr)}` : null;
  const ctx = context ? `${leftPercent(context)}% left` : null;
  const parts = [done && `☑ ${done}`, filesWord, prLine, ctx].filter(Boolean) as string[];
  if (!parts.length) return null;

  const toggle = () => {
    haptic.tap();
    layoutNext();
    setOpen((o) => !o);
  };
  return (
    <View style={styles.strip}>
      <Pressable onPress={toggle} style={({ pressed }) => [styles.head, pressed && { backgroundColor: C.press }]} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`Progress: ${parts.join(", ")}. ${open ? "Fold" : "Unfold"}`}>
        <Text style={styles.label}>Progress</Text>
        <Text style={styles.summary} numberOfLines={1}>
          {done ? <Text style={{ color: todos!.every((t) => t.status === "completed") ? C.done : C.running }}>☑ {done}</Text> : null}
          {done && (filesWord || prLine || ctx) ? <Text style={styles.dot}> · </Text> : null}
          {filesWord ? <Text>{filesWord}</Text> : null}
          {filesWord && (prLine || ctx) ? <Text style={styles.dot}> · </Text> : null}
          {pr && prLine ? <Text style={{ color: prColor(pr) }}>{prLine}</Text> : null}
          {prLine && ctx ? <Text style={styles.dot}> · </Text> : null}
          {context && ctx ? <Text style={{ color: contextLevel(context) === "ok" ? C.muted : contextLevel(context) === "warn" ? C.amber : C.error }}>{ctx}</Text> : null}
        </Text>
        <Text style={styles.chev}>{open ? "▴" : "▾"}</Text>
      </Pressable>
      {open ? (
        <View style={styles.body}>
          {todos?.length ? (
            <View style={styles.block} accessibilityLabel={`Todo list, ${done} done`}>
              {todos.map((t, i) => (
                <View key={i} style={styles.todo}>
                  <Text style={[styles.todoMark, { color: t.status === "completed" ? C.done : t.status === "in_progress" ? C.running : C.faint }]}>{TODO_MARK[t.status]}</Text>
                  <Text style={[styles.todoText, t.status === "completed" && styles.todoDone, t.status === "in_progress" && styles.todoNow]}>{t.status === "in_progress" ? (t.activeForm ?? t.content) : t.content}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {files && files.count ? (
            <Pressable onPress={() => router.push(changesHref(hostId, agent.id))} style={({ pressed }) => [styles.link, pressed && { backgroundColor: C.press }]} accessibilityRole="button">
              <Text style={styles.linkText}>
                {filesWord} changed <Text style={{ color: C.done }}>+{files.plus}</Text> <Text style={{ color: C.error }}>−{files.minus}</Text>
              </Text>
              <Text style={styles.go}>Changes ›</Text>
            </Pressable>
          ) : null}
          {pr ? (
            <Pressable onPress={() => void Linking.openURL(pr.url)} style={({ pressed }) => [styles.link, pressed && { backgroundColor: C.press }]} accessibilityRole="link">
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.linkText} numberOfLines={2}>
                  #{pr.number} {pr.title}
                </Text>
                <Text style={[styles.prWord, { color: prColor(pr) }]}>
                  {prWord(pr)}
                  {pr.failing.length ? `: ${pr.failing.join(", ")}` : ""}
                </Text>
              </View>
              <Text style={styles.go}>GitHub ›</Text>
            </Pressable>
          ) : null}
          {context ? (
            <Text style={styles.ctx}>
              {contextLabel(context)} · {contextDetail(context)}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, backgroundColor: C.panel },
  head: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: TAP, paddingHorizontal: 16 },
  label: { color: C.faint, fontSize: T.caption, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6 },
  summary: { flex: 1, color: C.muted, fontSize: T.note, fontVariant: ["tabular-nums"] },
  dot: { color: C.faint },
  chev: { color: C.accent, fontSize: T.small },
  body: { paddingHorizontal: 16, paddingBottom: 12, gap: 10 },
  block: { gap: 4 },
  todo: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  todoMark: { width: 14, fontSize: T.small, lineHeight: LH.small, textAlign: "center" },
  todoText: { flex: 1, color: C.text, fontSize: T.small, lineHeight: LH.small },
  todoDone: { color: C.faint, textDecorationLine: "line-through" },
  todoNow: { color: C.running, fontWeight: "600" },
  link: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: TAP, paddingHorizontal: 12, paddingVertical: 8, borderRadius: R.row, backgroundColor: C.raised },
  linkText: { flex: 1, color: C.text, fontSize: T.small, lineHeight: LH.small },
  prWord: { fontSize: T.note, fontWeight: "600" },
  go: { color: C.accent, fontSize: T.note, fontWeight: "600" },
  ctx: { color: C.muted, fontSize: T.note },
});
