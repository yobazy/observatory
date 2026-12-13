// Decisions (S83), the second tab: every open decision on every paired
// machine in one list, answered in place card after card without opening
// threads, as the desktop's Decisions (⌥⌘J) does and by its rules
// (waiting.ts, shared): a reply whose card asks you, with its options and a
// Send each; a thread stopped on a prompt in its terminal, with its buttons
// and Type into terminal. In the desktop's order (prompts first, then the
// newest). An answered card goes and the next moves up; swiped (or ⋯ › Put
// away) it stays away on this phone. All clear (S82) when the list
// empties. Pull to read them again. Decisions round 1: the backlog in two
// parts, Waiting now (prompts, and cards from the last few hours) and Older
// (folded, with Put away older than a day and Undo); chips to show one
// project or one machine (decisionView.ts).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useIsFocused } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TOP_PET } from "@shared/nebula/leadChat";
import { answered, bringBack, putAway, putAwayAll, recheck, setShown, useDecisions, type Decision } from "@/nebula/decisions";
import { facetsOf, filtered, NO_FILTER, olderThanDay, OLDER_MS, triage, type Filter } from "@/nebula/decisionView";
import { useApp } from "@/nebula/store";
import { refreshHost } from "@/nebula/client";
import { useProjectGroups } from "@/nebula/fleet";
import { useLeadsAcross } from "@/nebula/useLeads";
import { threadActions } from "@/nebula/threadActions";
import { toast } from "@/nebula/toast";
import { track } from "@/metrics/track";
import { DecisionCard } from "@/components/DecisionCard";
import { ProjectMark, type MarkPlace } from "@/components/ProjectMark";
import { OfflineBar } from "@/components/OfflineBar";
import { Sheet } from "@/components/Sheet";
import { TabHeader } from "@/components/TabHeader";
import { TAB_BAR_HEIGHT } from "@/components/TabBar";
import { AllClearMoment } from "@/components/Moments";
import { RollingCount, Skeleton } from "@/components/Motion";
import { listStyles } from "@/components/ProjectList";
import { layoutNext, useLayoutOnChange } from "@/lib/motion";
import { haptic } from "@/lib/haptics";
import { C, R, SLOP, T } from "@/theme";

/** While the tab is open, the waits' ages move on this often. */
const AGES_MS = 60_000;

type Row = { kind: "card"; d: Decision } | { kind: "older"; count: number; day: number };

export default function Decisions() {
  const { list, ready, reached } = useDecisions();
  const hosts = useApp((s) => s.hosts);
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const [pulling, setPulling] = useState(false);
  const [held, setHeld] = useState<Decision | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [olderOpen, setOlderOpen] = useState(false);
  const many = hosts.length > 1;

  // Read what came since on coming here (a reply can land without a status
  // change); after that a thread is read when its status moves, not on a
  // timer. The waits' ages move on while here.
  useEffect(() => {
    if (!focused) return;
    setShown(true);
    recheck();
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), AGES_MS);
    return () => {
      setShown(false);
      clearInterval(t);
    };
  }, [focused]);

  // How long the tab takes to show its first card (or to say none wait),
  // from coming on screen: no content, only the time.
  const shownAt = useRef<number | null>(null);
  useEffect(() => {
    if (focused) shownAt.current = Date.now();
  }, [focused]);
  useEffect(() => {
    if (shownAt.current === null || !focused || (!list.length && !ready)) return;
    track("timing", "decisions.first_card", { ms: Date.now() - shownAt.current, c: list.length });
    shownAt.current = null;
  }, [focused, list.length, ready]);

  const groups = useProjectGroups();
  const placesOf = useMemo(() => {
    const m = new Map<string, { name: string; places: MarkPlace[] }>();
    for (const g of groups) {
      const v = { name: g.name, places: g.locations.map((l) => ({ hostId: l.hostId, path: l.path })) };
      for (const l of g.locations) m.set(`${l.hostId}\n${l.projectId}`, v);
    }
    return m;
  }, [groups]);
  const nameOf = useCallback((d: Decision) => (d.project ? (placesOf.get(`${d.hostId}\n${d.project.id}`)?.name ?? d.project.name) : null), [placesOf]);
  const leads = useLeadsAcross();
  const pet = hosts.flatMap((h) => (leads[h.id] ?? []).filter((l) => l.projectId === null))[0]?.pet ?? TOP_PET;

  const facets = useMemo(() => facetsOf(list, nameOf), [list, nameOf]);
  // A filter whose project or machine has nothing left lets go.
  const live = useMemo(
    () => ({
      project: filter.project && facets.projects.some((f) => f.key === filter.project) ? filter.project : null,
      hostId: filter.hostId && facets.machines.some((f) => f.key === filter.hostId) ? filter.hostId : null,
    }),
    [filter, facets],
  );
  const shown = useMemo(() => filtered(list, live, nameOf), [list, live, nameOf]);
  const { fresh, older } = useMemo(() => triage(shown, now), [shown, now]);
  const day = useMemo(() => olderThanDay(older, now), [older, now]);
  const rows = useMemo<Row[]>(
    () => [...fresh.map((d) => ({ kind: "card" as const, d })), ...(older.length ? [{ kind: "older" as const, count: older.length, day: day.length }] : []), ...(olderOpen ? older.map((d) => ({ kind: "card" as const, d })) : [])],
    [fresh, older, olderOpen, day.length],
  );
  useLayoutOnChange(rows.map((r) => (r.kind === "card" ? r.d.id : `older:${r.count}`)).join("\n"));

  const onRefresh = useCallback(async () => {
    setPulling(true);
    haptic.press();
    await Promise.all(hosts.map((h) => refreshHost(h.id).catch(() => {})));
    recheck();
    setTimeout(() => setPulling(false), 400);
  }, [hosts]);

  const choose = (kind: "project" | "machine", key: string | null) => {
    haptic.tap();
    layoutNext();
    if (key === null) setFilter(NO_FILTER);
    else setFilter((f) => (kind === "project" ? { ...f, project: f.project === key ? null : key } : { ...f, hostId: f.hostId === key ? null : key }));
    track("action", "decisions.filter", { kind: key ? kind : "all" });
  };

  const putAwayDay = () => {
    const keys = putAwayAll(day);
    haptic.press();
    track("action", "decisions.put_away_older", { c: day.length });
    toast(`Put away ${day.length} older than a day`, 6_000, true, {
      label: "Undo",
      run: () => {
        bringBack(keys);
        track("action", "decisions.undo", { kind: "put_away_older" });
      },
    });
  };

  const filtering = !!(live.project || live.hostId);
  const hasFacets = facets.projects.length > 0 || facets.machines.length > 0;
  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <OfflineBar />
      <FlatList
        data={rows}
        keyExtractor={(r) => (r.kind === "card" ? r.d.id : "older")}
        initialNumToRender={Platform.OS === "web" ? 1000 : 6}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ paddingBottom: TAB_BAR_HEIGHT + 40 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={C.muted} />}
        ListHeaderComponent={
          <View style={styles.top}>
            <TabHeader title="Decisions" right={shown.length ? <RollingCount value={shown.length} style={styles.count} /> : undefined} />
            {hasFacets && list.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.facets} style={styles.facetStrip}>
                <FacetChip label="All" on={!filtering} onPress={() => choose("project", null)} />
                {facets.machines.map((f) => (
                  <FacetChip key={`m${f.key}`} label={f.label} count={f.count} on={live.hostId === f.key} onPress={() => choose("machine", f.key)} />
                ))}
                {facets.machines.length && facets.projects.length ? <View style={styles.facetGap} /> : null}
                {facets.projects.map((f) => (
                  <FacetChip key={`p${f.key}`} label={f.label} count={f.count} on={live.project === f.key} onPress={() => choose("project", f.key)} />
                ))}
              </ScrollView>
            ) : null}
            <AllClearMoment needs={list.length} reached={reached} pet={pet} />
            {list.length && !fresh.length && older.length ? <Text style={styles.nothingNew}>Nothing new in the last {OLDER_MS / 3600_000} hours.</Text> : null}
          </View>
        }
        renderItem={({ item }) => {
          if (item.kind === "older")
            return (
              <OlderHead
                count={item.count}
                day={item.day}
                open={olderOpen}
                onToggle={() => {
                  haptic.tap();
                  layoutNext();
                  setOlderOpen((o) => !o);
                }}
                onPutAway={putAwayDay}
              />
            );
          const d = item.d;
          const p = d.project && placesOf.get(`${d.hostId}\n${d.project.id}`);
          return (
            <DecisionCard
              d={d}
              now={now}
              machine={many ? d.hostName : undefined}
              mark={p ? <ProjectMark name={p.name} places={p.places} size={16} /> : undefined}
              onMore={() => {
                haptic.tap();
                setHeld(d);
              }}
              onAnswered={() => answered(d)}
              onPutAway={() => putAway(d)}
            />
          );
        }}
        ListEmptyComponent={
          ready || !hosts.length ? (
            <View style={styles.calm}>
              <Text style={styles.calmTitle}>Nothing waiting on you</Text>
              <Text style={listStyles.none}>When a thread asks you to decide something, or stops on a prompt, it shows here.</Text>
            </View>
          ) : (
            <Skeleton rows={3} label="Reading what's waiting" />
          )
        }
      />
      <Sheet
        open={!!held}
        title={held ? `${held.agent.name} · ${held.hostName}` : undefined}
        groups={
          held
            ? [
                [{ label: "Put away", detail: "Stays away until it asks something new", onPress: () => putAway(held) }],
                ...threadActions(held.hostId, held.agent, { here: "list", machine: hosts.find((h) => h.id === held.hostId)?.machine ?? held.hostName }),
              ]
            : []
        }
        onClose={() => setHeld(null)}
      />
    </View>
  );
}

function FacetChip({ label, count, on, onPress }: { label: string; count?: number; on: boolean; onPress(): void }) {
  return (
    <Pressable onPress={onPress} hitSlop={{ top: 6, bottom: 6 }} style={[styles.facet, on && styles.facetOn]} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={count === undefined ? "Show all" : `${label}, ${count} waiting`}>
      <Text style={[styles.facetText, on && styles.facetTextOn]} numberOfLines={1}>
        {label}
        {count !== undefined ? <Text style={[styles.facetCount, on && styles.facetTextOn]}>  {count}</Text> : null}
      </Text>
    </Pressable>
  );
}

/** Older: folded, with how many, and Put away older than a day once open. */
function OlderHead({ count, day, open, onToggle, onPutAway }: { count: number; day: number; open: boolean; onToggle(): void; onPutAway(): void }) {
  return (
    <View style={styles.older}>
      <Pressable onPress={onToggle} style={({ pressed }) => [styles.olderHead, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`Older, ${count}, waiting over ${OLDER_MS / 3600_000} hours`}>
        <Text style={styles.olderTitle}>
          {open ? "▾" : "▸"} Older <Text style={styles.olderCount}>{count}</Text>
        </Text>
        <Text style={styles.olderNote}>waiting over {OLDER_MS / 3600_000} hours</Text>
      </Pressable>
      {open && day ? (
        <Pressable onPress={onPutAway} hitSlop={SLOP} style={styles.dayBtn} accessibilityRole="button">
          <Text style={styles.dayText}>Put away the {day === 1 ? "one" : day} older than a day</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: 16, paddingBottom: 8, gap: 8 },
  count: { color: C.waiting, fontSize: 22, fontWeight: "700", paddingHorizontal: 6, fontVariant: ["tabular-nums"] },
  facetStrip: { marginHorizontal: -16 },
  facets: { paddingHorizontal: 16, gap: 6, alignItems: "center" },
  facetGap: { width: 6 },
  facet: { minHeight: 32, justifyContent: "center", paddingHorizontal: 12, borderRadius: R.pill, backgroundColor: C.raised },
  facetOn: { backgroundColor: C.text },
  facetText: { color: C.text, fontSize: T.small, fontWeight: "600" },
  facetCount: { color: C.faint, fontWeight: "600" },
  facetTextOn: { color: C.night },
  nothingNew: { color: C.muted, fontSize: T.small, paddingHorizontal: 4 },
  older: { marginHorizontal: 16, marginTop: 8, marginBottom: 10, gap: 8 },
  olderHead: { flexDirection: "row", alignItems: "baseline", gap: 10, minHeight: 36, paddingTop: 6 },
  olderTitle: { color: C.text, fontSize: T.title, fontWeight: "700" },
  olderCount: { color: C.muted, fontWeight: "600" },
  olderNote: { color: C.faint, fontSize: T.note },
  dayBtn: { alignSelf: "flex-start", paddingVertical: 6 },
  dayText: { color: C.accent, fontSize: T.small, fontWeight: "600" },
  calm: { paddingTop: 40, alignItems: "center", gap: 6, paddingHorizontal: 24 },
  calmTitle: { color: C.text, fontSize: 18, fontWeight: "600" },
});
