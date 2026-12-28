// Usage (S73, S75; opened from Settings › Usage and Home's usage line since
// S83, when it stopped being a tab): each machine's plan limits, a card per
// machine (one for machines signed in to the same account, usageCards.ts),
// each with a block
// per provider (most used first) and Orca's meters: the window, how much is
// used and left, a bar in the desktop's colours and when it resets. Pull to
// read them again. S82: a meter that changes while you look says its new
// numbers and eases to its new length rather than jumping.
import { UNDER_BAR } from "@/components/TabPage";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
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
  rolled,
} from "@shared/nebula/planLimits";
import { loadAllLimits, useLimits, useLimitsWatch } from "@/nebula/limits";
import { useApp } from "@/nebula/store";
import { usageCards } from "@/nebula/usageCards";
import { namesOf } from "@/nebula/useAway";
import { useNow } from "@/lib/useNow";
import { haptic } from "@/lib/haptics";
import { tweenMs } from "@/lib/joy";
import { native, useReduceMotion } from "@/lib/motion";
import { ReadNotice } from "@/components/ReadNotice";
import { Reaching } from "@/components/Reaching";
import { useAway } from "@/nebula/useAway";
import { C, LEVEL_COLOR, R, T } from "@/theme";
import { EDGE } from "@/lib/edge";

export default function Usage() {
  useLimitsWatch();
  const byHost = useLimits();
  const hosts = useApp((s) => s.hosts);
  const insets = useSafeAreaInsets();
  const cards = useMemo(() => usageCards(hosts.map((h) => ({ hostId: h.id, report: byHost[h.id]?.report ?? null }))), [hosts, byHost]);
  const all = useMemo(() => ({ providers: cards.flatMap((c) => c.report.providers) }), [cards]);
  const now = useNow(all);
  const [pulling, setPulling] = useState(false);
  const nameOf = (id: string) => hosts.find((h) => h.id === id)?.name ?? id;
  const waiting = hosts.filter((h) => !byHost[h.id]?.report);
  const { away, noDaemon } = useAway();
  const unreached = new Set([...away, ...noDaemon].map((h) => h.id));
  const read = Math.max(0, ...cards.flatMap((c) => c.report.providers.map((p) => p.updatedAt)));
  return (
    <ScrollView {...UNDER_BAR}
      contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 40 }]}
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={C.muted}
          onRefresh={async () => {
            setPulling(true);
            haptic.press();
            await loadAllLimits(true);
            setPulling(false);
          }}
        />
      }
    >
      {cards.map((c) => (
        <View key={c.hostIds.join(",")} style={styles.machine}>
          <Text style={styles.lead}>{c.hostIds.length > 1 ? `${namesOf(c.hostIds.map(nameOf))} · the same account` : `On ${nameOf(c.hostIds[0])}`}</Text>
          {byMostUsed(rolled(c.report, now).providers).map((p) => (
            <Card key={p.provider} p={p} now={now} />
          ))}
        </View>
      ))}
      {!cards.length && waiting.length && waiting.every((h) => unreached.has(h.id)) ? (
        <Reaching label="Reading usage" />
      ) : (
        waiting.map((h) => <ReadNotice key={h.id} subject={`usage on ${h.name}`} error={byHost[h.id]?.error ?? (unreached.has(h.id) ? `Can't reach ${h.name} now.` : null)} />)
      )}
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
      {p.error && <Text style={[styles.note, p.status === "error" && { color: C.amber }]}>{p.error}</Text>}
    </View>
  );
}

function Meter({ s, now }: { s: Section; now: number }) {
  const used = s.window.usedPercent;
  const color = LEVEL_COLOR[level(used)];
  const when = resetsIn(s.window, now);
  const still = useReduceMotion();
  // Used and left are the new numbers at once, so they always add up; only the
  // fill eases to them. It's the track's width, slid left by what isn't used: a
  // transform, so it moves on the native side.
  const [w, setW] = useState(0);
  const x = useRef(new Animated.Value(clampPercent(used))).current;
  const last = useRef(clampPercent(used));
  useEffect(() => {
    const to = clampPercent(used);
    const ms = tweenMs(last.current, to, still);
    last.current = to;
    if (!ms) return x.setValue(to);
    Animated.timing(x, { toValue: to, duration: ms, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  }, [used, still, x]);
  const slide = x.interpolate({ inputRange: [0, 100], outputRange: [-w, 0] });
  return (
    <View style={styles.meter} accessibilityLabel={`${s.title}: ${percentText(used)} used${when ? `, ${when}` : ""}`}>
      <View style={styles.row}>
        <Text style={styles.what}>{s.title}</Text>
        <Text style={styles.pct}>{percentText(used)}</Text>
      </View>
      <View style={styles.track} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        {w > 0 ? <Animated.View style={[styles.fill, { width: w, backgroundColor: color, transform: [{ translateX: slide }] }]} /> : null}
      </View>
      <View style={styles.row}>
        <Text style={styles.sub}>{leftText(used)}</Text>
        <Text style={styles.sub}>{when ?? ""}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 18 },
  machine: { gap: 10 },
  lead: { color: C.faint, fontSize: T.small, paddingHorizontal: 4 },
  card: { ...EDGE, backgroundColor: C.panel, borderRadius: R.card, padding: 14, gap: 14 },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { color: C.text, fontSize: T.title, fontWeight: "700" },
  plan: { color: C.muted, fontSize: T.caption, fontWeight: "600", backgroundColor: C.raised, borderRadius: R.pill, overflow: "hidden", paddingHorizontal: 8, paddingVertical: 2 },
  meter: { gap: 6 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  what: { color: C.muted, fontSize: T.label },
  pct: { color: C.text, fontSize: T.title, fontWeight: "600", fontVariant: ["tabular-nums"] },
  track: { height: 6, borderRadius: 3, backgroundColor: C.raised, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3 },
  sub: { color: C.faint, fontSize: T.note, fontVariant: ["tabular-nums"] },
  note: { color: C.faint, fontSize: T.note, lineHeight: 18 },
  foot: { color: C.faint, fontSize: T.caption, textAlign: "center", marginTop: 4 },
});
