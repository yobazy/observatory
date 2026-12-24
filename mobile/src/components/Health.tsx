// Session health on the phone (S85): the context meter in a thread's header
// (and a small mark on a row from 80% used), the "Context compacted while
// idle" divider over the recap it wrote, the auto-continue card at a thread
// stopped on a usage limit, and Settings › Sessions. The words and levels
// are the desktop's (`@shared/nebula/sessionHealth`); the data is each
// machine's (nebula/health.ts).
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Entry } from "@shared/nebula/transcript";
import {
  canResume,
  canStop,
  compactionLine,
  contextDetail,
  contextLabel,
  contextLevel,
  continueLine,
  recapOf,
  showOnRow,
  usedPercent,
  type ContextLevel,
  type ThreadContext,
} from "@shared/nebula/sessionHealth";
import { setHealthSettings, setThreadHealth, useHealthSettings, useThreadHealth } from "@/nebula/health";
import { useApp } from "@/nebula/store";
import { toast } from "@/nebula/toast";
import { errText } from "@/nebula/client";
import { haptic } from "@/lib/haptics";
import { IconLine, IconRow } from "./SettingRows";
import { TINT } from "./icons";
import { C, R, T } from "@/theme";
import { alpha } from "@/lib/colors";

const COLOR: Record<ContextLevel, string> = { ok: C.muted, warn: C.amber, high: C.error };

function Bar({ c, width }: { c: ThreadContext; width: number }) {
  return (
    <View style={[styles.track, { width }]}>
      <View style={[styles.fill, { width: Math.max(1, (width * usedPercent(c)) / 100), backgroundColor: COLOR[contextLevel(c)] }]} />
    </View>
  );
}

/** Under a thread's name: a short bar and "62% left". */
export function ContextMeter({ hostId, agentId }: { hostId: string; agentId: string }) {
  const c = useThreadHealth(hostId, agentId)?.context;
  if (!c) return null;
  const level = contextLevel(c);
  return (
    <View style={styles.meter} accessible accessibilityLabel={`${contextLabel(c)}, ${contextDetail(c)}`}>
      <Bar c={c} width={22} />
      <Text style={[styles.meterText, { color: level === "ok" ? C.faint : COLOR[level] }, level === "high" && styles.strong]}>{100 - usedPercent(c)}% left</Text>
    </View>
  );
}

/** A row's mark, only from 80% used. */
export function RowMeter({ hostId, agentId }: { hostId?: string; agentId: string }) {
  const c = useThreadHealth(hostId ?? "", agentId)?.context;
  if (!showOnRow(c)) return null;
  return (
    <View style={styles.rowMark} accessible accessibilityLabel={contextLabel(c)}>
      <Bar c={c} width={14} />
    </View>
  );
}

/** Over a recap Claude Code wrote while compacting: the divider, when it was
 *  an idle compaction. */
export function IdleDivider({ hostId, agentId, entry }: { hostId: string; agentId: string; entry: Entry }) {
  const idle = useThreadHealth(hostId, agentId)?.compactions.find((c) => recapOf(c, entry));
  if (!idle) return null;
  return (
    <View style={styles.divider} accessibilityRole="text">
      <View style={styles.rule} />
      <Text style={styles.dividerText}>{compactionLine(idle)}</Text>
      <View style={styles.rule} />
    </View>
  );
}

/** At the end of a thread stopped at a usage limit: when it goes on by
 *  itself, and Don't. `said`: its last reply, just above, is the CLI saying
 *  it hit the limit, so the card doesn't say that again. */
export function AutoContinueCard({ hostId, agentId, said }: { hostId: string; agentId: string; said?: boolean }) {
  const c = useThreadHealth(hostId, agentId)?.continue;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const line = continueLine(c, now);
  if (!c || !line) return null;
  const turn = (noContinue: boolean) => {
    haptic.tap();
    void setThreadHealth(hostId, agentId, { noContinue }).catch((e) => toast(errText(e)));
  };
  const skipped = c.state === "skipped";
  return (
    <View style={[styles.card, skipped && styles.cardOff]} accessibilityRole="summary">
      <View style={{ flex: 1 }}>
        {said ? null : <Text style={styles.cardWhy}>Stopped at a usage limit</Text>}
        <Text style={[styles.cardLine, skipped && styles.cardLineOff]}>{line}</Text>
      </View>
      {canStop(c) ? (
        <Pressable onPress={() => turn(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Don't auto-continue this thread" style={styles.cardBtn}>
          <Text style={styles.cardBtnText}>Don't</Text>
        </Pressable>
      ) : canResume(c) ? (
        <Pressable onPress={() => turn(false)} hitSlop={8} accessibilityRole="button" style={styles.cardBtn}>
          <Text style={styles.cardBtnText}>Auto-continue</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange(v: boolean): void }) {
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        onChange(!on);
      }}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={label}
      style={[styles.switch, on && styles.switchOn]}
    >
      <View style={[styles.knob, on && styles.knobOn]} />
    </Pressable>
  );
}

/** Settings › Sessions: each reached machine's two switches. */
export function SessionsSetting() {
  const hosts = useApp((s) => s.hosts);
  const all = useHealthSettings();
  const shown = hosts.filter((h) => all[h.id]);
  if (!shown.length) return <Text style={styles.empty}>No machine says yet. They need this version of Observatory.</Text>;
  // Rows for Settings' Sessions card.
  const set = (hostId: string, patch: { idleCompaction?: boolean; autoContinue?: boolean }) => void setHealthSettings(hostId, patch).catch((e) => toast(errText(e)));
  return (
    <View>
      {shown.map((h, i) => {
        const s = all[h.id]!;
        const named = shown.length > 1 ? ` on ${h.name}` : "";
        return (
          <View key={h.id}>
            {i > 0 && <View style={styles.line} />}
            {shown.length > 1 ? <Text style={styles.machine}>{h.name}</Text> : null}
            <IconRow
              icon="compress"
              tint={TINT.orange}
              label="Compact while idle"
              info="/compact before a big Claude thread's hour-long cache runs out, only at its prompt."
              right={<Toggle on={s.idleCompaction} label={`Compact while idle${named}`} onChange={(v) => set(h.id, { idleCompaction: v })} />}
            />
            <IconLine />
            <IconRow
              icon="clock"
              tint={TINT.teal}
              label="Continue after a limit"
              info="A minute after a usage limit resets, once. Each thread's card has Don't."
              right={<Toggle on={s.autoContinue} label={`Continue after a limit${named}`} onChange={(v) => set(h.id, { autoContinue: v })} />}
            />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 4, borderRadius: 2, backgroundColor: C.raised, overflow: "hidden" },
  fill: { height: 4, borderRadius: 2 },
  meter: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 2 },
  meterText: { fontSize: 11, fontVariant: ["tabular-nums"] },
  strong: { fontWeight: "700" },
  rowMark: { justifyContent: "center", height: 16 },
  divider: { flexDirection: "row", alignItems: "center", gap: 8, marginVertical: 4 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: C.faint, opacity: 0.6 },
  dividerText: { color: C.faint, fontSize: 12 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: alpha(C.amber, 0.35),
    backgroundColor: alpha(C.amber, 0.08),
    marginTop: 10,
  },
  cardOff: { borderColor: C.line, backgroundColor: C.raised },
  cardWhy: { color: C.muted, fontSize: 13 },
  cardLine: { color: C.text, fontSize: 16, fontWeight: "600", marginTop: 2 },
  cardLineOff: { fontWeight: "400", color: C.muted },
  cardBtn: { minHeight: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: C.panel, justifyContent: "center" },
  cardBtnText: { color: C.accent, fontSize: 15, fontWeight: "600" },
  group: { backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 16 },
  machine: { color: C.faint, fontSize: T.tiny, fontWeight: "600", paddingHorizontal: 16, paddingTop: 10, textTransform: "uppercase" },
  row: { minHeight: 52, paddingHorizontal: 16, paddingVertical: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  plain: { color: C.text, fontSize: 17 },
  sub: { color: C.faint, fontSize: 13, marginTop: 2 },
  empty: { color: C.faint, fontSize: T.small, padding: 16 },
  switch: { width: 50, height: 30, borderRadius: 15, backgroundColor: C.raised, padding: 3, justifyContent: "center" },
  switchOn: { backgroundColor: C.done },
  knob: { width: 24, height: 24, borderRadius: 12, backgroundColor: C.text },
  knobOn: { alignSelf: "flex-end" },
});
