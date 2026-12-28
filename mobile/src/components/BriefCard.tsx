// The morning brief (S98) as a card at the top of Chat (else of Tasks): its
// headline as the push said it, what finished overnight, what waits on you
// and the pipelines that failed (each opening its thread when the phone can
// place it, else Tasks, where failing pipelines are),
// and the Matrix's top idea (the brief's, else the best the phone sees now),
// which opens New task with it. × puts it away for the day.
import { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { upNext } from "@shared/nebula/taskStates";
import { localDay } from "@shared/nebula/ideaList";
import { useApp } from "@/nebula/store";
import { useMachines } from "@/nebula/fleet";
import { ideaHref, ideaMachinesOf } from "@/nebula/taskView";
import { threadHref } from "@/nebula/routes";
import { briefHeadline, hostOfItem, type Brief, type BriefItem } from "@/nebula/briefView";
import { haptic } from "@/lib/haptics";
import { C, LH, R, SLOP, T, TAP } from "@/theme";
import { Glyph } from "@/components/icons";

const SHOWN = 4;

export function BriefCard({ brief, homeId, onPutAway }: { brief: Brief; homeId: string; onPutAway(): void }) {
  const hosts = useApp((s) => s.hosts);
  const machines = useMachines();
  const next = useMemo(() => upNext(ideaMachinesOf(machines.filter((m) => m.world.loaded)), localDay(), 1)[0] ?? null, [machines]);
  const top = brief.top ?? (next ? { text: next.idea.text, project: next.project?.name ?? null } : null);
  const at = new Date(brief.at);
  const when = brief.at ? `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}` : "";

  const open = (i: BriefItem) => {
    haptic.tap();
    const h = hostOfItem(hosts, homeId, i);
    if (h && i.agent) router.push(threadHref(h.id, i.agent));
    else router.dismissTo("/tasks");
  };
  const rows = (title: string, list: BriefItem[], dot: string) =>
    list.length ? (
      <View style={styles.block}>
        <Text style={styles.label}>{title}</Text>
        {list.slice(0, SHOWN).map((i, n) => (
          <Pressable key={`${i.machine}/${i.agent ?? i.thread}/${n}`} onPress={() => open(i)} style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.press }]} accessibilityRole="button" accessibilityLabel={`${i.project ? `${i.project} · ` : ""}${i.thread}${i.said ? `: ${i.said}` : ""}`}>
            <View style={[styles.dot, { backgroundColor: dot }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.thread} numberOfLines={1}>
                {i.project ? <Text style={styles.project}>{i.project} · </Text> : null}
                {i.thread}
              </Text>
              {i.said ? (
                <Text style={styles.said} numberOfLines={2}>
                  {i.said}
                </Text>
              ) : null}
            </View>
          </Pressable>
        ))}
        {list.length > SHOWN ? <Text style={styles.more}>and {list.length - SHOWN} more, in Tasks</Text> : null}
      </View>
    ) : null;

  return (
    <View style={styles.card} accessibilityRole="summary">
      <View style={styles.head}>
        <Text style={styles.kicker}>Morning brief{when ? ` · ${when}` : ""}</Text>
        <Pressable
          hitSlop={SLOP}
          onPress={() => {
            haptic.tap();
            onPutAway();
          }}
          accessibilityRole="button"
          accessibilityLabel="Put the morning brief away for today"
          style={({ pressed }) => [styles.close, pressed && { opacity: 0.6 }]}
        >
          <Glyph id="close" color={C.muted} size={13} />
        </Pressable>
      </View>
      <Text style={styles.headline}>{briefHeadline(brief)}</Text>
      {rows("Finished overnight", brief.finished, C.done)}
      {rows("Waiting on you", brief.waiting, C.waiting)}
      {rows("Pipelines that failed", brief.failed, C.error)}
      {top ? (
        <Pressable
          onPress={() => {
            haptic.tap();
            if (next && next.idea.text === top.text) router.push(ideaHref(next));
            else router.dismissTo("/tasks");
          }}
          style={({ pressed }) => [styles.top, pressed && { backgroundColor: C.press }]}
          accessibilityRole="button"
          accessibilityLabel={`Top of the Matrix: ${top.text}`}
        >
          <Text style={styles.label}>Top of the Matrix</Text>
          <Text style={styles.thread} numberOfLines={2}>
            {top.project ? <Text style={styles.project}>{top.project} · </Text> : null}
            {top.text}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 14, backgroundColor: C.panel, borderRadius: R.card, padding: 14, gap: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  kicker: { color: C.accent, fontSize: T.label, fontWeight: "600" },
  close: { minWidth: TAP, minHeight: TAP, alignItems: "flex-end", justifyContent: "center", marginVertical: -12 },
  headline: { color: C.text, fontSize: T.title, lineHeight: LH.title, fontWeight: "700" },
  block: { gap: 2 },
  label: { color: C.muted, fontSize: T.note, lineHeight: LH.note, fontWeight: "600" },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 10, minHeight: TAP, paddingVertical: 6, borderRadius: R.row },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 7 },
  thread: { color: C.text, fontSize: T.body, lineHeight: LH.body },
  project: { color: C.muted },
  said: { color: C.faint, fontSize: T.small, lineHeight: LH.small },
  more: { color: C.faint, fontSize: T.note, lineHeight: LH.note, paddingLeft: 18 },
  top: { gap: 2, paddingVertical: 6, borderRadius: R.row },
});
