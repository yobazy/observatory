// Tasks (S96), the second tab, as Claude Duet's Tasks page: everything the
// agents are doing or waiting on you for, on every paired machine, each
// thread as a task by where it stands: Ready for you (what Decisions shows,
// then prompts and what's finished unread), Working, Stopped (ended, cut
// off, or at a usage limit), Up next (the best-scored ideas, with Start)
// and Resolved (folded). The grouping is shared (taskStates.ts); a row
// says where its thread is in a line (taskView.ts). Calm-down round 1: one
// bar says each state's size at a glance, and its pills narrow the list to
// a state (StateBar.tsx); the button by the title narrows it to a project
// or a machine (WhereFilter.tsx). Progress is here when you want it, so
// nothing has to tell you about it. A tap opens the thread. S107: the
// search button by the title is Go to (components/GoTo.tsx). S148: each
// machine's failing n8n pipelines list above Ready for you
// (components/PipelineRows.tsx), where a pipeline push opens.
import type { OfItem } from "@shared/nebula/hostItems";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform, Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { byState, readyWords, type NextIdea, type Task, type TaskState } from "@shared/nebula/taskStates";
import { useApp } from "@/nebula/store";
import { refreshHost } from "@/nebula/client";
import { useProjectGroups } from "@/nebula/fleet";
import { useTasks, useLiveLines } from "@/nebula/useTasks";
import { ideaHref, type LineParts } from "@/nebula/taskView";
import { lastReplyOf, recheck, useLastReply } from "@/nebula/decisions";
import { facetsFor, filtered, NO_FILTER, type Filter } from "@/nebula/decisionView";
import { rowSwipes } from "@/nebula/rowSwipes";
import { threadHref } from "@/nebula/routes";
import { track } from "@/metrics/track";
import { Reaching } from "@/components/Reaching";
import { TaskRow, IdeaRow } from "@/components/TaskRow";
import { BriefCard } from "@/components/BriefCard";
import { ErrorAlertCards } from "@/components/ErrorAlertCards";
import { useBrief } from "@/nebula/brief";
import { useAssistant } from "@/nebula/assistant";
import { ProjectMark, type MarkPlace } from "@/components/ProjectMark";
import { OfflineBar } from "@/components/OfflineBar";
import { ThreadHold } from "@/components/ThreadHold";
import { usePlus } from "@/components/usePlus";
import { Empty } from "@/components/Empty";
import { RollingCount } from "@/components/Motion";
import { StateBar } from "@/components/StateBar";
import { whereTool, whereWords } from "@/components/WhereFilter";
import { PipelineRows } from "@/components/PipelineRows";
import { usePipelineRows } from "@/nebula/pipelines";
import { useGoTo } from "@/components/GoTo";
import { TaskGlyph } from "@/components/icons";
import { RowCard } from "@/components/RowCard";
import { SwipeRow } from "@/components/SwipeRow";
import { sameProps } from "@/lib/same";
import { layoutNext } from "@/lib/motion";
import { useSteady } from "@/lib/steady";
import { useMinute } from "@/lib/useMinute";
import { ToTop } from "@/lib/toTop";
import { haptic } from "@/lib/haptics";
import { asTab } from "@/lib/tabs";
import { Narrowed } from "@/components/Narrowed";
import { FOOT, TabPage, UNDER_BAR } from "@/components/TabPage";
import { C, LH, SECTION, SMALL, T, TAP } from "@/theme";

/** A section's words grow this far, so they stay one line. */
const HEAD = 1.3;
/** Resolved, opened, shows this many; Projects has every thread. */
const RESOLVED_SHOWN = 40;

type Item = { kind: "task"; t: Task } | { kind: "idea"; n: NextIdea };
type Section = { key: TaskState; title: string; count: number; note?: string; data: Item[] };

const TITLE: Record<TaskState, string> = { ready: "Ready for you", working: "Working", stopped: "Stopped", next: "Up next", resolved: "Resolved" };
const COLOR: Record<TaskState, string> = { ready: C.waiting, working: C.running, stopped: C.amber, next: C.idle, resolved: C.done };
const ORDER: TaskState[] = ["ready", "working", "stopped", "next", "resolved"];
/** A state's pill: short. */
/** A pill with nothing behind it. */
const NONE: Record<TaskState, string> = { ready: "Nothing needs you", working: "Nothing is working", stopped: "Nothing has stopped", next: "Nothing is up next", resolved: "Nothing resolved yet" };
const SHORT: Record<TaskState, string> = { ready: "Ready", working: "Working", stopped: "Stopped", next: "Up next", resolved: "Resolved" };

export default asTab("tasks", TasksTab);

function TasksTab() {
  const hosts = useApp((s) => s.hosts);
  const focused = useIsFocused();
  // The morning brief (S98) shows here only while Chat has no assistant to show it on.
  const { at: assistantAt, home } = useAssistant();
  const brief = useBrief(!assistantAt && home ? home.hostId : null, focused);
  const now = useMinute(focused);
  const [active, setActive] = useState(AppState.currentState === "active");
  const [pulling, setPulling] = useState(false);
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [resolvedOpen, setResolvedOpen] = useState(false);
  /** One state only, from its pill; null for all. */
  const [only, setOnly] = useState<TaskState | null>(null);
  const list = useRef<SectionList<Item, Section>>(null);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => setActive(st === "active"));
    return () => sub.remove();
  }, []);
  const tasks = useTasks(now);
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
  const nameOf = useCallback(
    (x: { hostId: string; project: { id: string; name: string } | null }) => (x.project ? (placeOf.get(`${x.hostId}\n${x.project.id}`)?.name ?? x.project.name) : null),
    [placeOf],
  );
  // The machine says itself only where its project is on more than one (S75's rule).
  const machineOf = useCallback(
    (x: { hostId: string; hostName: string; project: { id: string } | null }) => {
      const places = x.project ? placeOf.get(`${x.hostId}\n${x.project.id}`)?.places.length : hosts.length;
      return (places ?? 0) > 1 ? x.hostName : undefined;
    },
    [placeOf, hosts.length],
  );
  const openTask = useCallback((t: Task) => {
    haptic.tap();
    track("action", "tasks.open", { kind: t.state }, t.hostId);
    router.push(threadHref(t.hostId, t.agent.id));
  }, []);
  const startIdea = useCallback((n: NextIdea) => {
    haptic.press();
    track("action", "tasks.start_idea", { c: Math.round(n.score.score) }, n.hostId);
    router.push(ideaHref(n));
  }, []);

  // The chips: the projects and machines of what's under way, waiting or up
  // next (Resolved would swamp the counts); a chip narrows Resolved too.
  const facetable = useMemo(() => [...tasks.all.filter((t) => t.state !== "resolved"), ...tasks.next], [tasks.all, tasks.next]);
  const { machines, projects, live: f } = useMemo(() => facetsFor(facetable, filter, nameOf), [facetable, filter, nameOf]);
  const filtering = !!(f.project || f.hostId);
  const by = useMemo(() => (filtering ? byState(filtered(tasks.all, f, nameOf)) : tasks.by), [filtering, tasks, f, nameOf]);
  const next = useMemo(() => (filtering ? filtered(tasks.next, f, nameOf) : tasks.next), [filtering, tasks.next, f, nameOf]);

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
  const pipes = usePipelineRows();
  /** What a filter leaves out that's waiting on you. */
  const elsewhere = tasks.by.ready.length - by.ready.length;
  const calm = !counts.ready && !counts.working && !counts.stopped && !pipes.length;

  const made = useMemo<Section[]>(() => {
    const out: Section[] = [];
    for (const key of ORDER) {
      if (only && key !== only) continue;
      if (key === "next") {
        if (tasks.ideas) out.push({ key, title: TITLE.next, count: next.length, data: next.map((n) => ({ kind: "idea", n })) });
        continue;
      }
      const rows = by[key];
      if (!rows.length) continue;
      const shown = key === "resolved" ? (resolvedOpen || only === "resolved" ? rows.slice(0, RESOLVED_SHOWN) : []) : rows;
      out.push({ key, title: TITLE[key], count: rows.length, note: key === "ready" ? readyWords(rows) : undefined, data: shown.map((t) => ({ kind: "task", t })) });
    }
    return out;
  }, [by, next, tasks.ideas, resolvedOpen, only]);
  // Not moved by the agents' news while you scroll or touch it (steady.ts).
  const { rows: sections, yours, list: steady } = useSteady(made, made.map((s) => `${s.key}:${s.data.map((d) => (d.kind === "task" ? d.t.key : d.n.key)).join(",")}`).join("\n"));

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
    yours();
    if (key === null) setFilter(NO_FILTER);
    else setFilter((x) => (kind === "project" ? { ...x, project: x.project === key ? null : key } : { ...x, hostId: x.hostId === key ? null : key }));
    track("action", "tasks.filter", { kind: key ? kind : "all" });
  };

  /** A state's pill: only that state, or (again) all of them. */
  const pick = (key: TaskState | null) => {
    haptic.tap();
    layoutNext();
    yours();
    setOnly(key);
    track("action", "tasks.only", { kind: key ?? "all" });
  };

  // Kept while what it shows is: coming to the tab, a sheet or a machine's
  // news that changes no row leaves it be.
  const shownList = useMemo(
    () => (
      <SectionList
        ref={list}
        {...UNDER_BAR}
        {...steady}
        sections={sections}
        // Where it stands too: one that goes to another part isn't followed there.
        keyExtractor={(it) => (it.kind === "task" ? `${it.t.state}:${it.t.key}` : `idea:${it.n.key}`)}
        initialNumToRender={Platform.OS === "web" ? 1000 : 12}
        stickySectionHeadersEnabled={false}
        onScrollToIndexFailed={() => {}}
        contentContainerStyle={{ paddingBottom: FOOT }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={C.muted} />}
        ListHeaderComponent={
          <View style={styles.top}>
            <OfflineBar said={!tasks.loaded} />
            <Narrowed words={whereWords(machines, projects, f)} onClear={() => choose("project", null)} />
            {/* S98: the morning brief, here when there's no Chat to show it. */}
            {brief.brief && home ? <BriefCard brief={brief.brief} homeId={home.hostId} onPutAway={brief.putAway} /> : null}
            <ErrorAlertCards on={focused && active} />
            {tasks.loaded ? (
              <StateBar states={ORDER.filter((k) => k !== "next" || tasks.ideas).map((k) => ({ key: k, label: SHORT[k], count: counts[k], color: COLOR[k] }))} on={only} onPick={pick} />
            ) : null}
            {!only || only === "ready" ? (
              <View style={styles.bleed}>
                <PipelineRows rows={pipes} now={now} machines={hosts.length} />
              </View>
            ) : null}
            {tasks.loaded && calm && (!only || only === "ready") ? (
              <View style={styles.calm} accessibilityRole="summary">
                <View style={styles.done}>
                  <TaskGlyph why="done" status="finished" size={32} />
                </View>
                <Text style={styles.calmTitle}>{filtering ? "Nothing here needs you" : "Nothing needs you"}</Text>
                {filtering && elsewhere ? <Text style={styles.calmBody}>{elsewhere === 1 ? "1 task does" : `${elsewhere} tasks do`} elsewhere</Text> : null}
              </View>
            ) : tasks.loaded && only && !counts[only] && !(only === "ready" && pipes.length) ? (
              <View style={styles.calm} accessibilityRole="summary">
                <Text style={styles.calmTitle}>{NONE[only]}</Text>
              </View>
            ) : null}
          </View>
        }
        renderSectionHeader={({ section }) =>
          only && section.key !== "resolved" ? null : (
            <SectionHead
              section={section}
              open={resolvedOpen || only === "resolved"}
              onToggle={() => {
                haptic.tap();
                layoutNext();
                yours();
                if (only === "resolved") setOnly(null);
                setResolvedOpen((o) => !(o || only === "resolved"));
              }}
            />
          )
        }
        renderItem={({ item, section, index }) => {
          const ends = { first: index === 0, last: index === section.data.length - 1 };
          if (item.kind === "idea") return <IdeaLine {...ends} next={item.n} machine={machineOf(item.n)} onStart={startIdea} />;
          const { t } = item;
          const place = t.project ? placeOf.get(`${t.hostId}\n${t.project.id}`) : undefined;
          return (
            <TaskLine
              {...ends}
              task={t}
              now={now}
              name={place?.name}
              places={place?.places}
              machine={machineOf(t)}
              live={live[t.key] ?? null}
              waiting={tasks.decisions.get(t.key)?.w ?? null}
              onOpen={openTask}
              yours={yours}
            />
          );
        }}
        ListEmptyComponent={tasks.loaded ? undefined : <Reaching rows={4} label="Connecting" />}
      />
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [focused && active, sections, steady.maintainVisibleContentPosition, now, live, pulling, onRefresh, machines, projects, f, brief.brief, home?.hostId, tasks, by, pipes, only, resolvedOpen, placeOf, machineOf],
  );

  const go = useGoTo("tasks");
  const plus = usePlus();
  const where = whereTool(machines, projects, f, choose);
  if (!hosts.length)
    return (
      <TabPage title="Tasks" tools={[]}>
        <Empty glyph="list" title="Pair a machine" body="See what your agents are doing." action="Pair" onAction={() => router.push("/pair")} />
      </TabPage>
    );

  return (
    <TabPage title="Tasks" tools={[...(where ? [where] : []), go.tool, plus]}>
      {shownList}
      <ToTop list={list} />
      {go.sheet}
    </TabPage>
  );
}

/** A task's row in its state's card, drawn again only when what it says
 *  changes: another thread moving works every row out afresh. */
const TaskLine = memo(function TaskLine({
  task,
  first,
  last,
  now,
  name,
  places,
  machine,
  live,
  waiting,
  onOpen,
  yours,
}: {
  task: Task & { item?: OfItem };
  first: boolean;
  last: boolean;
  now: number;
  /** Its project's name and places, for its mark. */
  name?: string;
  places?: MarkPlace[];
  machine?: string;
  onOpen(t: Task): void;
  /** Told as a swipe takes it from the list. */
  yours(): void;
} & Omit<LineParts, "limit" | "now" | "reply">) {
  const reply = useLastReply(task.key);
  const swipes = rowSwipes(task.hostId, task.item?.lead ?? task.agent, task.item?.members, yours);
  return (
    <RowCard first={first} last={last} inset={46}>
      <SwipeRow swipes={swipes}>
      <ThreadHold hostId={task.hostId} agent={task.item?.lead ?? task.agent} whole={task.item?.members}>
      {(more) => (
      <TaskRow
        task={task}
        now={now}
        mark={name && places ? <ProjectMark name={name} places={places} size={22} /> : undefined}
        machine={machine}
        parts={{ live, waiting, reply }}
        onPress={() => onOpen(task)}
        onLongPress={more}
        swipes={swipes}
      />
      )}
      </ThreadHold>
      </SwipeRow>
    </RowCard>
  );
}, sameProps);

const IdeaLine = memo(function IdeaLine({ next, first, last, machine, onStart }: { next: NextIdea; first: boolean; last: boolean; machine?: string; onStart(n: NextIdea): void }) {
  return (
    <RowCard first={first} last={last} inset={46}>
      <IdeaRow next={next} machine={machine} onStart={() => onStart(next)} />
    </RowCard>
  );
}, sameProps);

function SectionHead({ section, open, onToggle }: { section: Section; open: boolean; onToggle(): void }) {
  const title = (
    <View style={styles.headWords}>
      <View style={[styles.headDot, { backgroundColor: COLOR[section.key] }]} />
      <Text style={styles.sectionTitle} maxFontSizeMultiplier={HEAD}>{section.title}</Text>
      <RollingCount grows={HEAD} value={section.count} style={[styles.sectionTitle, styles.headCount]} />
    </View>
  );
  if (section.key === "resolved")
    return (
      <Pressable
        onPress={onToggle}
        style={({ pressed }) => [styles.sectionHead, pressed && { opacity: 0.7 }]}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`Resolved, ${section.count}. ${open ? "Hide" : "Show"}`}
      >
        {title}
        <Text style={styles.toggle}>{open ? "Hide" : "Show"}</Text>
      </Pressable>
    );
  return (
    <View style={styles.sectionHead} accessibilityRole="header" accessible accessibilityLabel={`${section.title}, ${section.note || section.count}`}>
      {title}
      {section.key === "ready" ? <Text style={styles.headNote} maxFontSizeMultiplier={SMALL}>{section.note}</Text> : null}
      {section.key === "next" && !section.count ? <Text style={styles.headNote} maxFontSizeMultiplier={SMALL}>No scored ideas</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: 16, paddingBottom: 2, gap: 14 },
  bleed: { marginHorizontal: -16 },
  calm: { paddingVertical: 28, gap: 12, alignItems: "center" },
  done: { width: 64, height: 64, borderRadius: 32, backgroundColor: C.panel, alignItems: "center", justifyContent: "center" },
  calmBody: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  calmTitle: { color: C.text, fontSize: T.heading, lineHeight: LH.heading, fontWeight: "700" },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 4, minHeight: TAP },
  headWords: { flex: 1, flexDirection: "row", alignItems: "center", gap: 7, flexWrap: "wrap" },
  headDot: { width: 7, height: 7, borderRadius: 4 },
  sectionTitle: { ...SECTION },
  headCount: { color: C.faint, fontVariant: ["tabular-nums"] },
  headNote: { color: C.faint, fontSize: T.note },
  toggle: { color: C.link, fontSize: T.small, fontWeight: "600" },
});
