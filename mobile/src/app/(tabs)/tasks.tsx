// Tasks (S96), the second tab, as Claude Duet's Tasks page: everything the
// agents are doing or waiting on you for, on every paired machine, each
// thread as a task by where it stands: Ready for you (what Decisions shows,
// then prompts and what's finished unread), Working, Stopped (ended, cut
// off, or at a usage limit), Up next (the best-scored ideas, with Start)
// and Resolved (folded). The grouping is shared (taskStates.ts); a row
// says where its thread is in a line (taskView.ts). The counts up top say
// each state's size at a glance, and a tap goes there; chips narrow it to
// a project or a machine, as Decisions' do. Progress is here when you want
// it, so nothing has to tell you about it. A tap opens the thread.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform, Pressable, RefreshControl, ScrollView, SectionList, StyleSheet, Text, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { byState, readySplit, type NextIdea, type Task, type TaskState } from "@shared/nebula/taskStates";
import { useApp } from "@/nebula/store";
import { refreshHost } from "@/nebula/client";
import { useProjectGroups } from "@/nebula/fleet";
import { useTasks, useLiveLines } from "@/nebula/useTasks";
import { ideaHref } from "@/nebula/taskView";
import { lastReplyOf, recheck, useReadTick } from "@/nebula/decisions";
import { facetsFor, filtered, NO_FILTER, type Filter } from "@/nebula/decisionView";
import { threadActions } from "@/nebula/threadActions";
import { threadHref } from "@/nebula/routes";
import { track } from "@/metrics/track";
import { TaskRow, IdeaRow } from "@/components/TaskRow";
import { BriefCard } from "@/components/BriefCard";
import { useBrief } from "@/nebula/brief";
import { useAssistant } from "@/nebula/assistant";
import { ProjectMark, type MarkPlace } from "@/components/ProjectMark";
import { OfflineBar } from "@/components/OfflineBar";
import { Sheet } from "@/components/Sheet";
import { TabHeader } from "@/components/TabHeader";
import { TAB_BAR_HEIGHT } from "@/components/TabBar";
import { Empty } from "@/components/Empty";
import { RollingCount, Skeleton } from "@/components/Motion";
import { listStyles } from "@/components/ProjectList";
import { layoutNext, useLayoutOnChange } from "@/lib/motion";
import { haptic } from "@/lib/haptics";
import { C, LH, R, SLOP, T, TAP } from "@/theme";

/** While the tab is open, the ages move on this often. */
const AGES_MS = 60_000;
/** Resolved, opened, shows this many; Projects has every thread. */
const RESOLVED_SHOWN = 40;

type Item = { kind: "task"; t: Task } | { kind: "idea"; n: NextIdea };
type Section = { key: TaskState; title: string; count: number; data: Item[] };

const TITLE: Record<TaskState, string> = { ready: "Ready for you", working: "Working", stopped: "Stopped", next: "Up next", resolved: "Resolved" };
const COLOR: Record<TaskState, string> = { ready: C.waiting, working: C.running, stopped: C.amber, next: C.accent, resolved: C.done };
const ORDER: TaskState[] = ["ready", "working", "stopped", "next", "resolved"];

export default function TasksTab() {
  const hosts = useApp((s) => s.hosts);
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  // The morning brief (S98) shows here only while Chat has no assistant to show it on.
  const { at: assistantAt, home } = useAssistant();
  const brief = useBrief(!assistantAt && home ? home.hostId : null, focused);
  const [now, setNow] = useState(() => Date.now());
  const [active, setActive] = useState(AppState.currentState === "active");
  const [pulling, setPulling] = useState(false);
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [resolvedOpen, setResolvedOpen] = useState(false);
  const [held, setHeld] = useState<Task | null>(null);
  const list = useRef<SectionList<Item, Section>>(null);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => setActive(st === "active"));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!focused) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), AGES_MS);
    return () => clearInterval(t);
  }, [focused]);

  const tasks = useTasks(now);
  const readTick = useReadTick();
  const live = useLiveLines(tasks.by.working, focused && active);

  const groups = useProjectGroups();
  const placeOf = useMemo(() => {
    const m = new Map<string, { name: string; places: MarkPlace[] }>();
    for (const g of groups) {
      const v = { name: g.name, places: g.locations.map((l) => ({ hostId: l.hostId, path: l.path })) };
      for (const l of g.locations) m.set(`${l.hostId}\n${l.projectId}`, v);
    }
    return m;
  }, [groups]);
  const nameOf = useCallback((x: { hostId: string; project: { id: string; name: string } | null }) => (x.project ? (placeOf.get(`${x.hostId}\n${x.project.id}`)?.name ?? x.project.name) : null), [placeOf]);
  // The machine says itself only where its project is on more than one (S75's rule).
  const machineOf = useCallback(
    (x: { hostId: string; hostName: string; project: { id: string } | null }) => {
      const places = x.project ? placeOf.get(`${x.hostId}\n${x.project.id}`)?.places.length : hosts.length;
      return (places ?? 0) > 1 ? x.hostName : undefined;
    },
    [placeOf, hosts.length],
  );
  const markOf = (x: { hostId: string; project: { id: string } | null }) => {
    const p = x.project && placeOf.get(`${x.hostId}\n${x.project.id}`);
    return p ? <ProjectMark name={p.name} places={p.places} size={22} /> : undefined;
  };

  // The chips: the projects and machines of what's under way, waiting or up
  // next (Resolved would swamp the counts); a chip narrows Resolved too.
  const facetable = useMemo(() => [...tasks.all.filter((t) => t.state !== "resolved"), ...tasks.next], [tasks.all, tasks.next]);
  const { machines, projects, live: f } = useMemo(() => facetsFor(facetable, filter, nameOf), [facetable, filter, nameOf]);
  const filtering = !!(f.project || f.hostId);
  const by = useMemo(() => (filtering ? byState(filtered(tasks.all, f, nameOf)) : tasks.by), [filtering, tasks, f, nameOf]);
  const next = useMemo(() => (filtering ? filtered(tasks.next, f, nameOf) : tasks.next), [filtering, tasks.next, f, nameOf]);
  const split = readySplit(by.ready);

  // A row says its thread's last reply from what Decisions has read. What
  // it kept from the last launch is only what each thread waits on, so on
  // coming here (and opening Resolved) the rows without one are read: their
  // newest few messages, the finished ones Decisions reads anyway.
  const shownRef = useRef(by);
  shownRef.current = by;
  useEffect(() => {
    if (!focused) return;
    const b = shownRef.current;
    const keys = [...b.ready, ...b.stopped, ...(resolvedOpen ? b.resolved.slice(0, RESOLVED_SHOWN) : [])].filter((t) => !lastReplyOf(t.key)).map((t) => t.key);
    if (keys.length) recheck(keys);
  }, [focused, resolvedOpen]);
  const counts: Record<TaskState, number> = { ready: by.ready.length, working: by.working.length, stopped: by.stopped.length, next: next.length, resolved: by.resolved.length };
  const calm = !counts.ready && !counts.working && !counts.stopped;

  const sections = useMemo<Section[]>(() => {
    const out: Section[] = [];
    for (const key of ORDER) {
      if (key === "next") {
        if (tasks.ideas) out.push({ key, title: TITLE.next, count: next.length, data: next.map((n) => ({ kind: "idea", n })) });
        continue;
      }
      const rows = by[key];
      if (!rows.length) continue;
      const shown = key === "resolved" ? (resolvedOpen ? rows.slice(0, RESOLVED_SHOWN) : []) : rows;
      out.push({ key, title: TITLE[key], count: rows.length, data: shown.map((t) => ({ kind: "task", t })) });
    }
    return out;
  }, [by, next, tasks.ideas, resolvedOpen]);
  useLayoutOnChange(sections.map((s) => `${s.key}:${s.data.map((d) => (d.kind === "task" ? d.t.key : d.n.key)).join(",")}`).join("\n"));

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
    else setFilter((x) => (kind === "project" ? { ...x, project: x.project === key ? null : key } : { ...x, hostId: x.hostId === key ? null : key }));
    track("action", "tasks.filter", { kind: key ? kind : "all" });
  };

  /** A count up top: to its section (Resolved opens first). */
  const goTo = (key: TaskState) => {
    haptic.tap();
    const open = key === "resolved" && !resolvedOpen;
    if (open) {
      layoutNext();
      setResolvedOpen(true);
    }
    track("action", "tasks.jump", { kind: key });
    setTimeout(
      () => {
        const at = sections.findIndex((s) => s.key === key);
        if (at >= 0) list.current?.scrollToLocation({ sectionIndex: at, itemIndex: 0, viewOffset: 48, animated: true });
      },
      open ? 60 : 0,
    );
  };

  if (!hosts.length)
    return (
      <View style={{ flex: 1, paddingTop: insets.top }}>
        <Empty title="Pair a machine" body="Tasks shows what the agents on your machines are doing and what waits on you." action="Pair" onAction={() => router.push("/pair")} />
      </View>
    );

  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <OfflineBar />
      <SectionList
        ref={list}
        sections={sections}
        keyExtractor={(it) => (it.kind === "task" ? it.t.key : `idea:${it.n.key}`)}
        initialNumToRender={Platform.OS === "web" ? 1000 : 12}
        stickySectionHeadersEnabled={false}
        onScrollToIndexFailed={() => {}}
        contentContainerStyle={{ paddingBottom: TAB_BAR_HEIGHT + 90 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={C.muted} />}
        ListHeaderComponent={
          <View style={styles.top}>
            <TabHeader title="Tasks" />
            {/* S98: the morning brief, here when there's no Chat to show it. */}
            {brief.brief && home ? <BriefCard brief={brief.brief} homeId={home.hostId} onPutAway={brief.putAway} /> : null}
            {tasks.loaded ? (
              <View style={styles.counts} accessibilityRole="summary">
                {ORDER.filter((k) => k !== "next" || tasks.ideas).map((k) => (
                  <Pressable
                    key={k}
                    onPress={() => counts[k] && goTo(k)}
                    disabled={!counts[k]}
                    style={({ pressed }) => [styles.count, pressed && { backgroundColor: C.press }]}
                    accessibilityRole="button"
                    accessibilityLabel={`${TITLE[k]}, ${counts[k]}`}
                  >
                    <RollingCount value={counts[k]} style={[styles.countN, { color: counts[k] ? COLOR[k] : C.faint }]} />
                    <Text style={styles.countLabel} numberOfLines={1}>
                      {k === "ready" ? "Ready" : TITLE[k]}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            {machines.length || projects.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.facets} style={styles.facetStrip}>
                <Chip label="All" on={!filtering} onPress={() => choose("project", null)} />
                {machines.map((m) => (
                  <Chip key={`m${m.key}`} label={m.label} count={m.count} on={f.hostId === m.key} onPress={() => choose("machine", m.key)} />
                ))}
                {machines.length && projects.length ? <View style={{ width: 6 }} /> : null}
                {projects.map((p) => (
                  <Chip key={`p${p.key}`} label={p.label} count={p.count} on={f.project === p.key} onPress={() => choose("project", p.key)} />
                ))}
              </ScrollView>
            ) : null}
            {tasks.loaded && calm ? (
              <View style={styles.calm} accessibilityRole="summary">
                <Text style={styles.calmTitle}>Nothing needs you</Text>
                <Text style={styles.calmBody}>
                  {filtering ? "Nothing here is working, waiting or stopped." : "No thread is working, waiting on you or stopped."}
                  {next.length ? ` Up next has ${next.length === 1 ? "an idea" : `${next.length} ideas`} worth starting.` : ""}
                </Text>
              </View>
            ) : null}
          </View>
        }
        renderSectionHeader={({ section }) => (
          <SectionHead
            section={section}
            split={section.key === "ready" ? split : null}
            open={resolvedOpen}
            onToggle={() => {
              haptic.tap();
              layoutNext();
              setResolvedOpen((o) => !o);
            }}
          />
        )}
        renderItem={({ item, section, index }) => (
          <View style={[listStyles.card, index === 0 && listStyles.cardTop, index === section.data.length - 1 && listStyles.cardBottom]}>
            {index > 0 && <View style={[listStyles.sep, { marginLeft: 46 }]} />}
            {item.kind === "idea" ? (
              <IdeaRow
                next={item.n}
                machine={machineOf(item.n)}
                onStart={() => {
                  haptic.press();
                  track("action", "tasks.start_idea", { c: Math.round(item.n.score.score) }, item.n.hostId);
                  router.push(ideaHref(item.n));
                }}
              />
            ) : (
              <TaskRow
                task={item.t}
                now={now}
                mark={markOf(item.t)}
                machine={machineOf(item.t)}
                parts={{
                  live: live[item.t.key] ?? null,
                  waiting: tasks.decisions.get(item.t.key)?.w ?? null,
                  // readTick: a reply read since the last render.
                  reply: readTick >= 0 ? lastReplyOf(item.t.key) : null,
                }}
                onPress={() => {
                  haptic.tap();
                  track("action", "tasks.open", { kind: item.t.state }, item.t.hostId);
                  router.push(threadHref(item.t.hostId, item.t.agent.id));
                }}
                onLongPress={() => {
                  haptic.heavy();
                  setHeld(item.t);
                }}
              />
            )}
          </View>
        )}
        ListEmptyComponent={tasks.loaded ? undefined : <Skeleton rows={4} label="Connecting" />}
      />
      <Sheet open={!!held} title={held ? `${held.agent.name} · ${held.hostName}` : undefined} groups={held ? threadActions(held.hostId, held.agent, { here: "list", machine: hosts.find((h) => h.id === held.hostId)?.machine ?? held.hostName }) : []} onClose={() => setHeld(null)} />
    </View>
  );
}

function SectionHead({ section, split, open, onToggle }: { section: Section; split: { decide: number; other: number } | null; open: boolean; onToggle(): void }) {
  const title = (
    <View style={styles.headWords}>
      <Text style={[styles.sectionTitle, { color: section.key === "resolved" ? C.muted : COLOR[section.key] }]}>{section.title}</Text>
      <RollingCount value={section.count} style={[styles.sectionTitle, styles.headCount]} />
      {split && split.decide ? (
        <Text style={styles.headNote}>
          {split.decide} to decide{split.other ? ` · ${split.other} more` : ""}
        </Text>
      ) : null}
    </View>
  );
  if (section.key === "resolved")
    return (
      <Pressable onPress={onToggle} style={({ pressed }) => [styles.sectionHead, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`Resolved, ${section.count}. ${open ? "Hide" : "Show"}`}>
        {title}
        <Text style={styles.toggle}>{open ? "Hide ▴" : "Show ▾"}</Text>
      </Pressable>
    );
  return (
    <View style={styles.sectionHead}>
      {title}
      {split && split.decide ? (
        <Pressable onPress={() => router.navigate("/decisions")} hitSlop={SLOP} accessibilityRole="button" accessibilityLabel="Open Decisions">
          <Text style={styles.toggle}>Decisions →</Text>
        </Pressable>
      ) : null}
      {section.key === "next" && !section.count ? <Text style={styles.headNote}>No scored ideas</Text> : null}
    </View>
  );
}

function Chip({ label, count, on, onPress }: { label: string; count?: number; on: boolean; onPress(): void }) {
  return (
    <Pressable onPress={onPress} hitSlop={{ top: 6, bottom: 6 }} style={[styles.chip, on && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={count === undefined ? "Show all" : `${label}, ${count}`}>
      <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1}>
        {label}
        {count !== undefined ? <Text style={[styles.chipCount, on && styles.chipTextOn]}>  {count}</Text> : null}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: 16, paddingBottom: 4, gap: 10 },
  counts: { flexDirection: "row", gap: 6 },
  count: { flex: 1, minHeight: TAP + 12, borderRadius: R.row, backgroundColor: C.panel, alignItems: "center", justifyContent: "center", paddingVertical: 6, paddingHorizontal: 2 },
  countN: { fontSize: T.heading, lineHeight: LH.heading, fontWeight: "700", fontVariant: ["tabular-nums"] },
  countLabel: { color: C.muted, fontSize: T.tiny, fontWeight: "600" },
  facetStrip: { marginHorizontal: -16 },
  facets: { paddingHorizontal: 16, gap: 6, alignItems: "center" },
  chip: { minHeight: 32, justifyContent: "center", paddingHorizontal: 12, borderRadius: R.pill, backgroundColor: C.raised },
  chipOn: { backgroundColor: C.accent },
  chipText: { color: C.text, fontSize: T.small, fontWeight: "600" },
  chipCount: { color: C.faint, fontWeight: "600" },
  chipTextOn: { color: C.accentInk },
  calm: { backgroundColor: C.panel, borderRadius: R.card, paddingHorizontal: 16, paddingVertical: 18, gap: 4, alignItems: "center" },
  calmTitle: { color: C.text, fontSize: T.heading, lineHeight: LH.heading, fontWeight: "600" },
  calmBody: { color: C.muted, fontSize: T.small, lineHeight: LH.small, textAlign: "center" },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 6, minHeight: TAP },
  headWords: { flex: 1, flexDirection: "row", alignItems: "baseline", gap: 7, flexWrap: "wrap" },
  sectionTitle: { fontSize: T.note, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6 },
  headCount: { color: C.faint, fontVariant: ["tabular-nums"] },
  headNote: { color: C.faint, fontSize: T.note },
  toggle: { color: C.accent, fontSize: T.small, fontWeight: "600" },
});
