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
// now big, then the rest muted: "8 now · 16". Calm-down round 2: the chips
// are one "Everywhere ▾" button by the title, as Tasks' (WhereFilter.tsx),
// and the count a line under the title.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useIsFocused } from "expo-router";
import { TOP_PET } from "@shared/nebula/leadChat";
import { threadsToAnswer } from "@shared/nebula/taskStates";
import { answered, bringBack, putAway, putAwayAll, recheck, recut, setShown, useCut, useDecisions, type Decision } from "@/nebula/decisions";
import { facetsFor, NO_FILTER, olderThanDay, OLDER_MS, triage, type Filter } from "@/nebula/decisionView";
import { useApp } from "@/nebula/store";
import { refreshHost } from "@/nebula/client";
import { useProjectGroups } from "@/nebula/fleet";
import { useLeadsAcross } from "@/nebula/useLeads";
import { threadActions } from "@/nebula/threadActions";
import { toast } from "@/nebula/toast";
import { track } from "@/metrics/track";
import { Reaching } from "@/components/Reaching";
import { Land } from "@/components/Arrival";
import { DecisionCard } from "@/components/DecisionCard";
import type { MarkPlace } from "@/components/ProjectMark";
import { OfflineBar } from "@/components/OfflineBar";
import { Sheet, type SheetAction } from "@/components/Sheet";
import { Narrowed } from "@/components/Narrowed";
import { FOOT, TabPage, UNDER_BAR } from "@/components/TabPage";
import { AllClearMoment } from "@/components/Moments";
import { RollingCount } from "@/components/Motion";
import { TaskGlyph } from "@/components/icons";
import { asTab } from "@/lib/tabs";
import { Chevron } from "@/components/icons/Chevron";
import { whereTool, whereWords } from "@/components/WhereFilter";
import { listStyles } from "@/components/ProjectList";
import { layoutNext } from "@/lib/motion";
import { useSteady } from "@/lib/steady";
import { useMinute } from "@/lib/useMinute";
import { ToTop } from "@/lib/toTop";
import { haptic } from "@/lib/haptics";
import { C, LH, R, SLOP, T, TAP } from "@/theme";


/** How long after a tap on Older its cards come in with a fade; drawn later, by a scroll, they're simply there. */
const OPENING_MS = 500;

type Row = { kind: "card"; d: Decision } | { kind: "older"; count: number; day: number };

export default asTab("decisions", Decisions);

function Decisions() {
  const { list, ready, reached } = useDecisions();
  const hosts = useApp((s) => s.hosts);
  const focused = useIsFocused();
  const [pulling, setPulling] = useState(false);
  const [held, setHeld] = useState<Decision | null>(null);
  const now = useMinute(focused);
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
    recut();
    return () => setShown(false);
  }, [focused]);

  // How long the tab takes to show its first card (or to say none wait),
  // from coming on screen: no content, only the time.
  const shownAt = useRef<number | null>(null);
  const cards = useRef<FlatList<Row>>(null);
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
  const made = useMemo<Row[]>(
    () => [
      ...fresh.map((d) => ({ kind: "card" as const, d })),
      ...(older.length ? [{ kind: "older" as const, count: older.length, day: day.length }] : []),
      ...(olderOpen ? older.map((d) => ({ kind: "card" as const, d })) : []),
    ],
    [fresh, older, olderOpen, day.length],
  );
  // Opened, Older's cards fade in as the list draws them, a few at a time
  // and after the tap's own render, so a layout animation would miss most.
  const openedAt = useRef(0);
  const opening = Date.now() - openedAt.current < OPENING_MS;
  // A card coming in doesn't move the one you're swiping or reading.
  const { rows, yours, list: steady } = useSteady(made, made.map((r) => (r.kind === "card" ? r.d.id : `older:${r.count}`)).join("\n"), !opening);
  const went = useCallback((d: Decision) => (yours(), answered(d)), [yours]);
  const away = useCallback(
    (d: Decision) => {
      yours();
      const keys = putAway(d);
      toast(`Put away ${d.agent.name}`, 5_000, true, { label: "Undo", run: () => (yours(), bringBack(keys)) });
    },
    [yours],
  );
  const menu = useCallback(
    (d: Decision, native = true): SheetAction[][] => [
      [{ label: "Put away", symbol: "tray.and.arrow.down", note: "Stays away until it asks something new", onPress: () => away(d) }],
      ...threadActions(d.hostId, d.agent, { here: "list", native, machine: hosts.find((h) => h.id === d.hostId)?.machine ?? d.hostName }),
    ],
    [away, hosts],
  );
  const freshIds = useMemo(() => new Set(fresh.map((d) => d.id)), [fresh]);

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
    yours();
    if (key === null) setFilter(NO_FILTER);
    else setFilter((f) => (kind === "project" ? { ...f, project: f.project === key ? null : key } : { ...f, hostId: f.hostId === key ? null : key }));
    track("action", "decisions.filter", { kind: key ? kind : "all" });
  };

  const putAwayDay = () => {
    yours();
    const keys = putAwayAll(day);
    haptic.press();
    track("action", "decisions.put_away_older", { c: day.length });
    toast(`Put away ${day.length} older than a day`, 6_000, true, {
      label: "Undo",
      run: () => {
        yours();
        bringBack(keys);
        track("action", "decisions.undo", { kind: "put_away_older" });
      },
    });
  };

  const filtering = !!(live.project || live.hostId);
  // Kept while what it shows is, as Tasks' is.
  const shownList = useMemo(
    () => (
      <FlatList
        ref={cards}
        {...steady}
        data={rows}
        keyExtractor={(r) => (r.kind === "card" ? r.d.id : "older")}
        initialNumToRender={Platform.OS === "web" ? 1000 : 6}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        {...UNDER_BAR}
        contentContainerStyle={{ paddingBottom: FOOT }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={C.muted} />}
        ListHeaderComponent={
          <View style={styles.top}>
            <OfflineBar said={!list.length && !ready} />
            <Narrowed words={whereWords(machines, projects, live)} onClear={() => choose("project", null)} />
            {/* How many wait now, then the rest muted (round 3), under the title so the filter fits beside it. */}
            {shown.length ? (
              <View
                style={styles.countRow}
                accessible
                accessibilityLabel={`${threadsToAnswer(fresh.length)} now${filtering ? `, ${shown.length} shown of ${list.length}` : older.length ? `, ${list.length} in all` : ""}`}
              >
                <RollingCount value={fresh.length} style={[styles.count, !fresh.length && { color: C.muted }]} />
                <Text style={styles.countOf}>{threadsToAnswer(fresh.length).replace(/^\d+ /, "")} now{filtering ? ` · ${shown.length} of ${list.length} shown` : older.length ? ` · ${list.length} in all` : ""}</Text>
              </View>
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
                  if (olderOpen) layoutNext();
                  else openedAt.current = Date.now();
                  yours();
                  setOlderOpen(!olderOpen);
                }}
                onPutAway={putAwayDay}
              />
            );
          const d = item.d;
          const p = d.project && placesOf.get(`${d.hostId}\n${d.project.id}`);
          return (
            <Land on={!freshIds.has(d.id) && Date.now() - openedAt.current < OPENING_MS}>
            <DecisionCard
              d={d}
              now={now}
              // The machine only where its project is on more than one (S75's rule).
              machine={many && (p ? p.places.length > 1 : true) ? d.hostName : undefined}
              project={p?.name}
              places={p?.places}
              onMore={setHeld}
              menu={menu}
              onAnswered={went}
              onPutAway={away}
            />
            </Land>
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
              <View style={styles.done}>
                <TaskGlyph why="done" status="finished" size={32} />
              </View>
              <Text style={styles.calmTitle}>Nothing waiting on you</Text>
            </View>
          ) : (
            <Reaching rows={3} label="Reading what's waiting" />
          )
        }
      />
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, steady.maintainVisibleContentPosition, now, pulling, onRefresh, list.length, shown.length, fresh.length, older.length, day, machines, projects, live, filtering, reached, ready, pet, olderOpen, many, placesOf, hosts.length],
  );

  const where = list.length ? whereTool(machines, projects, live, choose) : null;
  return (
    <TabPage title="Decisions" tools={where ? [where] : []}>
      {shownList}
      <ToTop list={cards} />
      <Sheet
        open={!!held}
        title={held ? `${held.agent.name} · ${held.hostName}` : undefined}
        groups={held ? menu(held, false) : []}
        onClose={() => setHeld(null)}
      />
    </TabPage>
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
        <Text style={styles.olderShow}>{open ? "Hide" : "Show"}</Text>
        <Chevron open={open} color={C.accent} />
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
  countRow: { flexDirection: "row", alignItems: "baseline", gap: 6, paddingHorizontal: 4 },
  count: { color: C.waiting, fontSize: T.title, fontWeight: "700", fontVariant: ["tabular-nums"] },
  countOf: { color: C.muted, fontSize: T.small, fontVariant: ["tabular-nums"] },
  nothingNew: { color: C.muted, fontSize: T.small, paddingHorizontal: 4 },
  older: { marginHorizontal: 16, marginTop: 8, marginBottom: 10, gap: 6 },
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
  olderShow: { color: C.link, fontSize: T.small, fontWeight: "600" },
  dayBtn: { alignSelf: "flex-start", paddingVertical: 6, paddingHorizontal: 14 },
  dayText: { color: C.link, fontSize: T.small, fontWeight: "600" },
  done: { width: 64, height: 64, borderRadius: 32, backgroundColor: C.panel, alignItems: "center", justifyContent: "center" },
  calm: { paddingTop: 80, alignItems: "center", gap: 16, paddingHorizontal: 24 },
  calmTitle: { color: C.text, fontSize: T.heading, lineHeight: LH.heading, textAlign: "center", fontWeight: "700" },
});
