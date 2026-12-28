// A thread's changes (S66): its checkout's git state, then each changed file
// with its +/− counts; a tap opens the file's diff, coloured, numbered and
// scrolling sideways for long lines. Uncommitted, or the whole branch
// against main.
import { useCallback, useEffect, useState, useRef } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { DiffFile } from "@shared/nebula/diffParse";
import { useTreeNames } from "@/nebula/copies";
import { useLive } from "@/nebula/store";
import { previewHref, useHostId } from "@/nebula/routes";
import { previewable } from "@/nebula/previewFiles";
import { errText } from "@/nebula/client";
import { baseBranch, gitStatus, loadChanges, type Changes, type GitStatus, type Scope } from "@/nebula/changes";
import { Segmented } from "@/components/Segmented";
import { DiffLines, Scrolls } from "@/components/DiffLines";
import { Chevron } from "@/components/icons/Chevron";
import { OfflineBar } from "@/components/OfflineBar";
import { Reaching } from "@/components/Reaching";
import { Empty } from "@/components/Empty";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { ReadNotice } from "@/components/ReadNotice";
import { C, MONO, R, T } from "@/theme";
import { EDGE } from "@/lib/edge";

const STATUS: Record<DiffFile["status"], [string, string]> = {
  added: ["A", C.done],
  deleted: ["D", C.error],
  modified: ["M", C.amber],
  renamed: ["R", C.running],
  untracked: ["U", C.done],
};

export default function ChangesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const hostId = useHostId();
  const { world, socket } = useLive(hostId);
  const agent = world.agents[id];
  const wt = agent ? world.worktrees[agent.worktree_id] : undefined;
  const nameOf = useTreeNames();
  const up = socket === "up";
  const insets = useSafeAreaInsets();
  const [scope, setScope] = useState<Scope>("uncommitted");
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [changes, setChanges] = useState<Changes | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const base = wt ? baseBranch(hostId, wt) : null;

  // Only the newest ask is shown: the other tab's answer may come in late.
  const asked = useRef(0);
  // Its long diffs draw the lines near the screen as it scrolls.
  const scrolls = useRef(new Scrolls()).current;
  const load = useCallback(async () => {
    if (!wt || !up) return;
    const mine = ++asked.current;
    try {
      const [s, c] = await Promise.all([gitStatus(hostId, wt).catch(() => null), loadChanges(hostId, wt, scope)]);
      if (mine !== asked.current) return;
      setStatus(s);
      setChanges(c);
      setError("");
    } catch (e) {
      if (mine === asked.current) setError(errText(e));
    }
  }, [hostId, wt, up, scope]);
  useEffect(() => setChanges(null), [scope]);
  useEffect(() => {
    void load();
  }, [load]);

  const [pulling, setPulling] = useState(false);
  const toggle = (path: string) => {
    haptic.tap();
    layoutNext();
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });
  };

  if (!wt && !world.loaded)
    return (
      <View style={{ flex: 1 }}>
        <Stack.Screen options={{ title: "Changes" }} />
        <Reaching hosts={[hostId]} rows={5} label="Connecting" />
      </View>
    );
  if (!wt) return <Empty title="No checkout" body="This thread's checkout isn't on this machine any more." />;
  const total = changes?.files.reduce((a, f) => [a[0] + f.insertions, a[1] + f.deletions], [0, 0]) ?? [0, 0];

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: "Changes" }} />
      <OfflineBar hosts={[hostId]} />
      <FlatList
        data={changes?.files ?? []}
        onScroll={scrolls.tell}
        onContentSizeChange={scrolls.tell}
        scrollEventThrottle={32}
        keyExtractor={(f) => f.path}
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 10 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => (setPulling(true), void load().finally(() => setPulling(false)))} tintColor={C.muted} />}
        ListHeaderComponent={
          <View style={{ gap: 12, marginBottom: 4 }}>
            <View style={styles.summary}>
              <Text style={styles.branch} numberOfLines={1}>
                {status?.branch ?? nameOf(hostId, wt)}
              </Text>
              <Text style={styles.meta}>
                {[
                  status && status.ahead ? `${status.ahead} to push` : null,
                  status && status.behind ? `${status.behind} behind` : null,
                  status?.lastCommit ? `last commit: ${status.lastCommit.subject}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || " "}
              </Text>
            </View>
            {base && (
              <Segmented<Scope>
                value={scope}
                onChange={setScope}
                options={[
                  { id: "uncommitted", label: "Uncommitted" },
                  { id: "branch", label: `Branch vs ${base}` },
                ]}
              />
            )}
            {changes && (
              <Text style={styles.count}>
                {changes.files.length} {changes.files.length === 1 ? "file" : "files"}
                <Text style={{ color: C.done }}>  +{total[0]}</Text>
                <Text style={{ color: C.error }}>  −{total[1]}</Text>
                {changes.truncated ? <Text style={{ color: C.amber }}>  · cut short, it's big</Text> : null}
              </Text>
            )}
            {error ? <ReadNotice subject="changes" error={error} /> : null}
          </View>
        }
        ListEmptyComponent={
          changes && !error ? (
            <Text style={styles.none}>{scope === "branch" ? `Nothing on this branch that ${base} lacks.` : "Nothing uncommitted."}</Text>
          ) : error ? undefined : (
            <Reaching hosts={[hostId]} rows={4} label="Reading changes" />
          )
        }
        renderItem={({ item: f }) => {
          const [letter, color] = STATUS[f.status];
          const shown = open.has(f.path);
          return (
            <View style={styles.file}>
              {/* Side by side, not one in the other: VoiceOver reaches both. */}
              <View style={styles.fileRow}>
              <Pressable onPress={() => toggle(f.path)} style={({ pressed }) => [styles.fileHead, pressed && { backgroundColor: C.press }]} accessibilityRole="button" accessibilityState={{ expanded: shown }}>
                <Text style={[styles.letter, { color }]}>{letter}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name} numberOfLines={1}>
                    {f.path.split("/").pop()}
                  </Text>
                  <Text style={styles.dir} numberOfLines={1}>
                    {f.oldPath ? `was ${f.oldPath}, now ` : ""}
                    {f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "."}
                  </Text>
                </View>
                <Text style={styles.plus}>+{f.insertions}</Text>
                <Text style={styles.minus}>−{f.deletions}</Text>
                <Chevron open={shown} />
              </Pressable>
                {/* S81: a picture, page or doc opens full screen, a picture with Before / After. */}
                {previewable(f.path) && f.status !== "deleted" ? (
                  <Pressable
                    onPress={() => {
                      haptic.tap();
                      router.push(previewHref(hostId, `${wt.path}/${f.path}`, id, changes?.against));
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 6, right: 14 }}
                    style={({ pressed }) => [styles.preview, pressed && { opacity: 0.6 }]}
                    accessibilityRole="button"
                    accessibilityLabel={`Preview ${f.path.split("/").pop()}`}
                  >
                    <Text style={styles.previewText}>Preview</Text>
                  </Pressable>
                ) : null}
              </View>
              {shown && (
                <View style={styles.diff}>
                  {f.binary || f.tooBig ? (
                    <Text style={styles.none}>{f.binary ? "A binary file." : "Too big to show."}</Text>
                  ) : (
                    <DiffLines path={f.path} hunks={f.hunks} scrolls={scrolls} />
                  )}
                </View>
              )}
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  summary: { gap: 3 },
  branch: { color: C.text, fontSize: T.title, fontWeight: "700", fontFamily: MONO },
  meta: { color: C.faint, fontSize: T.note },
  count: { color: C.muted, fontSize: T.small, fontWeight: "600" },
  none: { color: C.faint, fontSize: T.small, padding: 12 },
  file: { ...EDGE, backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  fileRow: { flexDirection: "row", alignItems: "center" },
  fileHead: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, minHeight: 54 },
  letter: { fontFamily: MONO, fontSize: T.small, fontWeight: "700", width: 14 },
  name: { color: C.text, fontSize: T.label, fontWeight: "600" },
  dir: { color: C.faint, fontSize: T.caption },
  plus: { color: C.done, fontSize: T.note, fontFamily: MONO },
  preview: { marginLeft: 2, paddingHorizontal: 12, minHeight: 32, justifyContent: "center", borderRadius: R.pill, backgroundColor: C.raised },
  previewText: { color: C.link, fontSize: T.note, fontWeight: "600" },
  minus: { color: C.error, fontSize: T.note, fontFamily: MONO },
  diff: { backgroundColor: C.term, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
});
