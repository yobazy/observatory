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
// project or one machine (decisionView.ts). Round 2: a card you've tapped
// on, or whose answer is held, stays in Waiting now (what's older is worked
// out on coming here and on a pull, not while you look); the project chips
// are the chosen machine's; filtered to nothing says so, never All clear;
// the count says "3 of 7" when filtered. Round 3: Waiting now and Older
// come from one moment the badge and Home share (`recut`: on coming here
// and on a pull); a card leaves Waiting now only then, and not while your
// hand is on it, and never moves up on a tap. The header says what waits
// now big, then the rest muted: "8 now · 16".
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useIsFocused } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TOP_PET } from "@shared/nebula/leadChat";
import { answered, bringBack, putAway, putAwayAll, recheck, recut, setShown, useCut, useDecisions, type Decision } from "@/nebula/decisions";
import { facetsFor, NO_FILTER, olderThanDay, OLDER_MS, triage, type Filter } from "@/nebula/decisionView";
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
import { TaskGlyph } from "@/components/icons";
import { listStyles } from "@/components/ProjectList";
import { layoutNext, useLayoutOnChange } from "@/lib/motion";
import { haptic } from "@/lib/haptics";
import { C, R, SLOP, T, TAP } from "@/theme";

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
  /** What's older is worked out from this: on coming here and on a pull. */
  const { cut, stay } = useCut();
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
    recut();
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

  const { machines, projects, live, shown } = useMemo(() => facetsFor(list, filter, nameOf), [list, filter, nameOf]);
  const { fresh, older } = useMemo(() => triage(shown, cut, (d) => stay.has(d.id)), [shown, cut, stay]);
  const day = useMemo(() => olderThanDay(older, cut), [older, cut]);
  const rows = useMemo<Row[]>(
    () => [
      ...fresh.map((d) => ({ kind: "card" as const, d })),
      ...(older.length ? [{ kind: "older" as const, count: older.length, day: day.length }] : []),
      ...(olderOpen ? older.map((d) => ({ kind: "card" as const, d })) : []),
    ],
    [fresh, older, olderOpen, day.length],
  );
  useLayoutOnChange(rows.map((r) => (r.kind === "card" ? r.d.id : `older:${r.count}`)).join("\n"));

  const onRefresh = useCallback(async () => {
    setPulling(true);
    haptic.press();
    await Promise.all(hosts.map((h) => refreshHost(h.id).catch(() => {})));
    recheck();
    recut();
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
  const hasFacets = projects.length > 0 || machines.length > 0;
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
            <TabHeader
              title="Decisions"
              right={
                shown.length ? (
                  <View
                    style={styles.countRow}
                    accessible
                    accessibilityLabel={`${fresh.length} waiting now${filtering ? `, ${shown.length} shown of ${list.length}` : older.length ? `, ${list.length} in all` : ""}`}
                  >
                    <RollingCount value={fresh.length} style={[styles.count, !fresh.length && { color: C.muted }]} />
                    <Text style={styles.countOf}>now{filtering ? ` · ${shown.length} of ${list.length}` : older.length ? ` · ${list.length}` : ""}</Text>
                  </View>
                ) : undefined
              }
            />
            {hasFacets && list.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.facets} style={styles.facetStrip}>
                <FacetChip label="All" on={!filtering} onPress={() => choose("project", null)} />
                {machines.map((f) => (
                  <FacetChip key={`m${f.key}`} label={f.label} count={f.count} on={live.hostId === f.key} onPress={() => choose("machine", f.key)} />
                ))}
                {machines.length && projects.length ? <View style={styles.facetGap} /> : null}
                {projects.map((f) => (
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
              // The machine only where its project is on more than one (S75's rule).
              machine={many && (p ? p.places.length > 1 : true) ? d.hostName : undefined}
              mark={p ? <ProjectMark name={p.name} places={p.places} size={20} /> : undefined}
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
          list.length ? (
            // Filtered to nothing: never All clear while cards wait elsewhere.
            <View style={styles.calm}>
              <Text style={listStyles.none}>None here</Text>
              <Pressable onPress={() => choose("project", null)} hitSlop={SLOP} accessibilityRole="button">
                <Text style={styles.dayText}>Show all {list.length}</Text>
              </Pressable>
            </View>
          ) : ready || !hosts.length ? (
            <View style={styles.calm} accessible accessibilityLabel="Nothing waiting on you">
              <TaskGlyph why="done" status="finished" size={28} />
              <Text style={styles.calmTitle}>Nothing waiting on you</Text>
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
    <Pressable
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6 }}
      style={[styles.facet, on && styles.facetOn]}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={count === undefined ? "Show all" : `${label}, ${count} waiting`}
    >
      <Text style={[styles.facetText, on && styles.facetTextOn]} numberOfLines={1}>
        {label}
        {count !== undefined ? <Text style={[styles.facetCount, on && styles.facetTextOn]}> {count}</Text> : null}
      </Text>
    </Pressable>
  );
}

/** Older: folded, with how many, and Put away older than a day once open. */
function OlderHead({ count, day, open, onToggle, onPutAway }: { count: number; day: number; open: boolean; onToggle(): void; onPutAway(): void }) {
  return (
    <View style={styles.older}>
      <Pressable
        onPress={onToggle}
        style={({ pressed }) => [styles.olderHead, pressed && { backgroundColor: C.press }]}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`Older, ${count}, waiting over ${OLDER_MS / 3600_000} hours`}
      >
        <View style={styles.olderWords}>
          <Text style={styles.olderTitle}>
            Older <Text style={styles.olderCount}>{count}</Text>
          </Text>
          <Text style={styles.olderNote}>waiting over {OLDER_MS / 3600_000} hours</Text>
        </View>
        {/* Says it opens: a row of its own with Show / Hide, not a faint label. */}
        <Text style={styles.olderShow}>{open ? "Hide ▴" : "Show ▾"}</Text>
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
  countRow: { flexDirection: "row", alignItems: "baseline", gap: 4, paddingHorizontal: 6 },
  count: { color: C.waiting, fontSize: T.heading, fontWeight: "700", fontVariant: ["tabular-nums"] },
  countOf: { color: C.muted, fontSize: T.label, fontWeight: "600", fontVariant: ["tabular-nums"] },
  facetStrip: { marginHorizontal: -16 },
  facets: { paddingHorizontal: 16, gap: 6, alignItems: "center" },
  facetGap: { width: 6 },
  facet: { minHeight: 32, justifyContent: "center", paddingHorizontal: 12, borderRadius: R.pill, backgroundColor: C.raised },
  // Chosen is filled accent, as a picked option is.
  facetOn: { backgroundColor: C.accent },
  facetText: { color: C.text, fontSize: T.small, fontWeight: "600" },
  facetCount: { color: C.faint, fontWeight: "600" },
  facetTextOn: { color: C.accentInk },
  nothingNew: { color: C.muted, fontSize: T.small, paddingHorizontal: 4 },
  older: { marginHorizontal: 12, marginTop: 8, marginBottom: 10, gap: 6 },
  // A quiet row that says it opens, lighter than the cards under it.
  olderHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: TAP,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: R.row,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  olderWords: { flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 8 },
  olderTitle: { color: C.muted, fontSize: T.label, fontWeight: "600" },
  olderCount: { color: C.muted, fontWeight: "600", fontVariant: ["tabular-nums"] },
  olderNote: { color: C.faint, fontSize: T.note },
  olderShow: { color: C.accent, fontSize: T.small, fontWeight: "600" },
  dayBtn: { alignSelf: "flex-start", paddingVertical: 6, paddingHorizontal: 14 },
  dayText: { color: C.accent, fontSize: T.small, fontWeight: "600" },
  calm: { paddingTop: 40, alignItems: "center", gap: 6, paddingHorizontal: 24 },
  calmTitle: { color: C.muted, fontSize: T.label, fontWeight: "600" },
});
