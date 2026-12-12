// Usage (S73): this machine's plan limits, a card per provider (most used
// first) with Orca's meters: the window, how much is used and left, a bar in
// the desktop's colours and when it resets. Pull to read them again.
import { useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  byMostUsed,
  clampPercent,
  extraText,
  leftText,
  level,
  percentText,
  planLabel,
  providerName,
  resetDuration,
  resetsIn,
  sections,
  type ProviderLimits,
  type Section,
} from "@shared/nebula/planLimits";
import { loadLimits, useLimits, useLimitsWatch } from "@/nebula/limits";
import { useApp } from "@/nebula/store";
import { useNow } from "@/lib/useNow";
import { haptic } from "@/lib/haptics";
import { C, LEVEL_COLOR, R } from "@/theme";

export default function Usage() {
  useLimitsWatch();
  const { report, error } = useLimits();
  const host = useApp((s) => s.host?.name ?? "this machine");
  const insets = useSafeAreaInsets();
  const now = useNow(report);
  const [pulling, setPulling] = useState(false);
  const providers = report ? byMostUsed(report.providers) : [];
  const read = Math.max(0, ...providers.map((p) => p.updatedAt));
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 24 }]}
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={C.muted}
          onRefresh={async () => {
            setPulling(true);
            haptic.press();
            await loadLimits(true);
            setPulling(false);
          }}
        />
      }
    >
      <Text style={styles.lead}>Plan limits on {host}</Text>
      {!report && <Text style={styles.note}>{error ? `Couldn't read them: ${error}` : "Reading…"}</Text>}
      {providers.map((p) => (
        <Card key={p.provider} p={p} now={now} />
      ))}
      {read > 0 && <Text style={styles.foot}>Read {now - read < 60_000 ? "just now" : `${resetDuration(now - read)} ago`}. Pull to read again.</Text>}
    </ScrollView>
  );
}

function Card({ p, now }: { p: ProviderLimits; now: number }) {
  const rows = sections(p);
  const extra = extraText(p.extra);
  const plan = planLabel(p.plan);
  return (
    <View style={styles.card} accessibilityLabel={providerName(p.provider)}>
      <View style={styles.head}>
        <Text style={styles.name}>{providerName(p.provider)}</Text>
        {plan && <Text style={styles.plan}>{plan}</Text>}
      </View>
      {rows.map((s) => (
        <Meter key={s.key} s={s} now={now} />
      ))}
      {extra && <Text style={styles.note}>{extra}</Text>}
      {p.error && <Text style={[styles.note, p.status === "error" && { color: C.muted }]}>{p.status === "error" ? `⚠︎ ${p.error}` : p.error}</Text>}
    </View>
  );
}

function Meter({ s, now }: { s: Section; now: number }) {
  const used = s.window.usedPercent;
  const color = LEVEL_COLOR[level(used)];
  const when = resetsIn(s.window, now);
  return (
    <View style={styles.meter} accessibilityLabel={`${s.title}: ${percentText(used)} used${when ? `, ${when}` : ""}`}>
      <View style={styles.row}>
        <Text style={styles.what}>{s.title}</Text>
        <Text style={styles.pct}>{percentText(used)}</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${clampPercent(used)}%`, backgroundColor: color }]} />
      </View>
      <View style={styles.row}>
        <Text style={styles.sub}>{leftText(used)}</Text>
        <Text style={styles.sub}>{when ?? ""}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 12 },
  lead: { color: C.faint, fontSize: 14, paddingHorizontal: 4 },
  card: { backgroundColor: C.panel, borderRadius: R.card, padding: 14, gap: 14 },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { color: C.text, fontSize: 17, fontWeight: "700" },
  plan: { color: C.muted, fontSize: 12, fontWeight: "600", backgroundColor: C.raised, borderRadius: R.pill, overflow: "hidden", paddingHorizontal: 8, paddingVertical: 2 },
  meter: { gap: 6 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  what: { color: C.muted, fontSize: 15 },
  pct: { color: C.text, fontSize: 17, fontWeight: "600", fontVariant: ["tabular-nums"] },
  track: { height: 6, borderRadius: 3, backgroundColor: C.raised, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3 },
  sub: { color: C.faint, fontSize: 13, fontVariant: ["tabular-nums"] },
  note: { color: C.faint, fontSize: 13, lineHeight: 18 },
  foot: { color: C.faint, fontSize: 12, textAlign: "center", marginTop: 4 },
});
