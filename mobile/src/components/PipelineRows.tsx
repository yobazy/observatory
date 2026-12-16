// Failing pipelines on Tasks (S148), above Ready for you: each machine's n8n
// workflows whose latest run failed, folded per workflow ("Pipeline ·
// Ingest failed ×3 · Fetch feed"). A tap opens that run in n8n's editor in
// Safari; a long press, or ⋯, opens its sheet with Retry and Dismiss.
import { useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { relativeTime } from "@shared/nebula/age";
import { editorUrl } from "@shared/nebula/n8n";
import { pipelineLine, type PipelineRow } from "@/nebula/home";
import { dismissPipeline, retryPipeline } from "@/nebula/pipelines";
import { track } from "@/metrics/track";
import { haptic } from "@/lib/haptics";
import { Sheet } from "./Sheet";
import { listStyles } from "./ProjectList";
import { C, LH, T, TAP } from "@/theme";

const open = (row: PipelineRow) => void Linking.openURL(editorUrl(row.base, row.failure.workflowId, row.failure.latestId)).catch(() => {});

export function PipelineRows({ rows, now, machines }: { rows: PipelineRow[]; now: number; machines: number }) {
  const [held, setHeld] = useState<PipelineRow | null>(null);
  if (!rows.length) return null;
  return (
    <View>
      <View style={styles.head} accessibilityRole="header" accessible accessibilityLabel={`Pipelines, ${rows.length}`}>
        <View style={styles.dot} />
        <Text style={styles.title}>Pipelines</Text>
        <Text style={[styles.title, styles.count]}>{rows.length}</Text>
      </View>
      {rows.map((r, i) => (
        <View key={r.key} style={[listStyles.card, i === 0 && listStyles.cardTop, i === rows.length - 1 && listStyles.cardBottom]}>
          {i > 0 && <View style={[listStyles.sep, { marginLeft: 46 }]} />}
          <Pressable
            onPress={() => {
              haptic.tap();
              track("action", "tasks.pipeline_open", {}, r.hostId);
              open(r);
            }}
            onLongPress={() => {
              haptic.heavy();
              setHeld(r);
            }}
            delayLongPress={350}
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.press }]}
            accessibilityRole="button"
            accessibilityLabel={`${pipelineLine(r.failure)}. ${r.failure.error ?? ""}`}
            accessibilityHint="Opens the run in n8n. Long press for Retry and Dismiss."
          >
            <View style={styles.lead}>
              <View style={styles.mark} />
            </View>
            <View style={styles.body}>
              <View style={styles.top}>
                <Text style={styles.name} numberOfLines={2}>
                  {pipelineLine(r.failure)}
                </Text>
                {machines > 1 ? <Text style={styles.machine}>{r.hostName}</Text> : null}
                <Text style={styles.age}>{r.failure.at ? relativeTime(r.failure.at, now) : ""}</Text>
              </View>
              {r.failure.error ? (
                <Text style={styles.line} numberOfLines={2}>
                  {r.failure.error}
                </Text>
              ) : null}
            </View>
            <Pressable onPress={() => setHeld(r)} hitSlop={8} style={styles.more} accessibilityRole="button" accessibilityLabel={`${r.failure.name}: more`}>
              <Text style={styles.moreText}>⋯</Text>
            </Pressable>
          </Pressable>
        </View>
      ))}
      <Sheet
        open={!!held}
        title={held ? `${held.failure.name} · ${held.hostName}` : undefined}
        groups={
          held
            ? [
                [
                  { label: "Open in n8n", detail: "The failed run, in Safari", onPress: () => open(held) },
                  { label: "Retry", detail: "With the workflow as it is now", onPress: () => void retryPipeline(held) },
                ],
                [{ label: "Dismiss", detail: "Until it fails again", onPress: () => void dismissPipeline(held) }],
              ]
            : []
        }
        onClose={() => setHeld(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 4, minHeight: TAP },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.error },
  title: { color: C.muted, fontSize: T.note, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6 },
  count: { color: C.faint, fontVariant: ["tabular-nums"] },
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 10, paddingRight: 8, paddingLeft: 10, minHeight: 60, gap: 4 },
  lead: { width: 34, alignItems: "center", alignSelf: "flex-start", paddingTop: 6 },
  mark: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.error },
  body: { flex: 1, gap: 2 },
  top: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { color: C.text, fontSize: T.body, fontWeight: "500", flexShrink: 1, marginRight: "auto" },
  machine: { color: C.muted, fontSize: T.tiny, fontWeight: "600", backgroundColor: C.raised, borderRadius: 6, overflow: "hidden", paddingHorizontal: 6, paddingVertical: 1 },
  age: { color: C.faint, fontSize: T.note, fontVariant: ["tabular-nums"] },
  line: { fontSize: T.small, lineHeight: LH.small, color: C.muted },
  more: { minWidth: 32, minHeight: TAP, alignItems: "center", justifyContent: "center" },
  moreText: { color: C.muted, fontSize: 20, lineHeight: 20 },
});
