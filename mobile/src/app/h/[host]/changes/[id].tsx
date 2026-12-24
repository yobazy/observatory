// A thread's changes (S66): its checkout's git state, then each changed file
// with its +/− counts; a tap opens the file's diff, coloured, numbered and
// scrolling sideways for long lines. Uncommitted, or the whole branch
// against main.
import { useCallback, useEffect, useState, useRef } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { DiffFile } from "@shared/nebula/diffParse";
import { useLive } from "@/nebula/store";
import { previewHref, useHostId } from "@/nebula/routes";
import { previewable } from "@/nebula/previewFiles";
import { errText } from "@/nebula/client";
import { baseBranch, gitStatus, loadChanges, type Changes, type GitStatus, type Scope } from "@/nebula/changes";
import { Segmented } from "@/components/Segmented";
import { CodeLine } from "@/components/CodeLine";
import { Empty } from "@/components/Empty";
import { haptic } from "@/lib/haptics";
import { ReadNotice } from "@/components/ReadNotice";
import { C, MONO, R } from "@/theme";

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
  const up = socket === "up";
  const insets = useSafeAreaInsets();
  const [scope, setScope] = useState<Scope>("uncommitted");
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [changes, setChanges] = useState<Changes | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const base = wt ? baseBranch(hostId, wt) : null;

  // Only the newest ask is shown: the other tab's answer may come in late.
  const asked = useRef(0);
  const load = useCallback(async () => {
    if (!wt || !up) return;
    const mine = ++asked.current;
    setLoading(true);
    try {
      const [s, c] = await Promise.all([gitStatus(hostId, wt).catch(() => null), loadChanges(hostId, wt, scope)]);
      if (mine !== asked.current) return;
      setStatus(s);
      setChanges(c);
      setError("");
    } catch (e) {
      if (mine === asked.current) setError(errText(e));
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  }, [hostId, wt, up, scope]);
  useEffect(() => setChanges(null), [scope]);
  useEffect(() => {
    void load();
  }, [load]);

  const toggle = (path: string) => {
    haptic.tap();
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });
  };

  if (!wt) return <Empty title="No checkout" body="This thread's checkout isn't on this machine any more." />;
  const total = changes?.files.reduce((a, f) => [a[0] + f.insertions, a[1] + f.deletions], [0, 0]) ?? [0, 0];

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: "Changes" }} />
      <FlatList
        data={changes?.files ?? []}
        keyExtractor={(f) => f.path}
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 10 }}
        refreshControl={<RefreshControl refreshing={loading && !!changes} onRefresh={() => void load()} tintColor={C.muted} />}
        ListHeaderComponent={
          <View style={{ gap: 12, marginBottom: 4 }}>
            <View style={styles.summary}>
              <Text style={styles.branch} numberOfLines={1}>
                {status?.branch ?? wt.branch}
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
          ) : loading && !error ? (
            <ReadNotice subject="changes" />
          ) : undefined
        }
        renderItem={({ item: f }) => {
          const [letter, color] = STATUS[f.status];
          const shown = open.has(f.path);
          const lines = f.hunks.flatMap((h) => [{ hunk: h.header }, ...h.lines.map((l) => ({ line: l }))]);
          const width = String(Math.max(1, ...f.hunks.flatMap((h) => h.lines.map((l) => l.new ?? l.old ?? 0)))).length;
          return (
            <View style={styles.file}>
              <Pressable onPress={() => toggle(f.path)} style={styles.fileHead} accessibilityRole="button" accessibilityState={{ expanded: shown }}>
                <Text style={[styles.letter, { color }]}>{letter}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name} numberOfLines={1}>
                    {f.path.split("/").pop()}
                  </Text>
                  <Text style={styles.dir} numberOfLines={1}>
                    {f.oldPath ? `${f.oldPath} → ` : ""}
                    {f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "."}
                  </Text>
                </View>
                <Text style={styles.plus}>+{f.insertions}</Text>
                <Text style={styles.minus}>−{f.deletions}</Text>
                {/* S81: a picture, page or doc opens full screen, a picture with Before / After. */}
                {previewable(f.path) && f.status !== "deleted" ? (
                  <Pressable
                    onPress={() => {
                      haptic.tap();
                      router.push(previewHref(hostId, `${wt.path}/${f.path}`, id, changes?.against));
                    }}
                    hitSlop={6}
                    style={styles.preview}
                    accessibilityRole="button"
                    accessibilityLabel={`Preview ${f.path.split("/").pop()}`}
                  >
                    <Text style={styles.previewText}>Preview</Text>
                  </Pressable>
                ) : null}
              </Pressable>
              {shown && (
                <View style={styles.diff}>
                  {f.binary || f.tooBig ? (
                    <Text style={styles.none}>{f.binary ? "A binary file." : "Too big to show."}</Text>
                  ) : (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ minWidth: "100%" }}>
                      <View style={{ paddingVertical: 6, flexGrow: 1 }}>
                        {lines.map((x, i) =>
                          "hunk" in x ? (
                            <Text key={i} style={styles.hunk}>
                              {x.hunk}
                            </Text>
                          ) : (
                            <CodeLine key={i} n={x.line.new ?? x.line.old ?? ""} text={x.line.text} path={f.path} mark={x.line.kind} width={width} />
                          ),
                        )}
                      </View>
                    </ScrollView>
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
  branch: { color: C.text, fontSize: 17, fontWeight: "700", fontFamily: MONO },
  meta: { color: C.faint, fontSize: 13 },
  count: { color: C.muted, fontSize: 14, fontWeight: "600" },
  none: { color: C.faint, fontSize: 14, padding: 12 },
  file: { backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  fileHead: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, minHeight: 54 },
  letter: { fontFamily: MONO, fontSize: 14, fontWeight: "700", width: 14 },
  name: { color: C.text, fontSize: 15, fontWeight: "600" },
  dir: { color: C.faint, fontSize: 12 },
  plus: { color: C.done, fontSize: 13, fontFamily: MONO },
  preview: { marginLeft: 2, paddingHorizontal: 10, paddingVertical: 5, borderRadius: R.pill, backgroundColor: C.raised },
  previewText: { color: C.accent, fontSize: 13, fontWeight: "600" },
  minus: { color: C.error, fontSize: 13, fontFamily: MONO },
  diff: { backgroundColor: C.term, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  hunk: { color: C.running, fontFamily: MONO, fontSize: 12, paddingHorizontal: 10, paddingVertical: 4, opacity: 0.8 },
});
