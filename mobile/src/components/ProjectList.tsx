// Projects (S69, S75): every project across the paired machines, one section
// each however many machines have it, its machines named under it ("pc ·
// mac", one not reached greyed), and its threads. On more than one machine
// they come a machine at a time under its name, its lead's chat first
// (machineBlocks.ts), never mixed.
// Search narrows the threads and projects. ⋯ starts a task in it, opens a
// terminal on one of its machines in its main checkout (S71), adds it to
// another machine (S68's clone, prefilled with its origin) or removes it
// from one. Pull down for fresh worlds and origins. A project with a lead
// starts with its chat (one per machine that has one); the leads' own
// threads aren't listed (S77). A tap on a project's header folds it to
// that line (kept on the phone, collapse.ts); an open one shows its first
// threads and "Show N more"; the header's ⋯ folds or opens them all; a
// search opens every match for as long as it lasts. S82: a fold, and Show N
// more, ease open and shut. S97: a project opens as a channel (its chat,
// tasks and notes) from its header; the chevron folds it. The assistant's
// own project isn't one: it's the Chat tab.
import type { OfItem } from "@shared/nebula/hostItems";
import { useFoldRows, useItemPrs } from "@/nebula/items";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { isCollapsed, readFolded, setAll, setCollapsed, visibleRows } from "@/nebula/collapse";
import { Reaching } from "@/components/Reaching";
import { Empty } from "./Empty";
import { TabHeader } from "./TabHeader";
import { layoutNext } from "@/lib/motion";
import { useSteady } from "@/lib/steady";
import { Platform, Pressable, RefreshControl, SectionList, StyleSheet, Text, TextInput, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { groupThreads, type HostThread } from "@shared/nebula/projectThreads";
import { setApp, useApp } from "@/nebula/store";
import { conn, errText, refreshHost } from "@/nebula/client";
import { forgetOrigins, useMachines, useProjectGroups } from "@/nebula/fleet";
import { machineBlocks, type MachineBlock } from "@/nebula/machineBlocks";
import type { Location, ProjectGroup } from "@/nebula/projectGroups";
import { matches, needsYou } from "@/nebula/home";
import { projectSettingsHref, threadHref } from "@/nebula/routes";
import { isAssistant } from "@shared/nebula/assistant";
import { rowSwipes } from "@/nebula/rowSwipes";
import { threadActions } from "@/nebula/threadActions";
import { openShellAt } from "@/nebula/shellNav";
import { toast } from "@/nebula/toast";
import { ThreadRow } from "./ThreadRow";
import { ProjectHead } from "./ProjectHead";
import { MoreButton } from "./MoreButton";
import { RowCard } from "./RowCard";
import { SwipeRow } from "./SwipeRow";
import { keepEach, sameProps } from "@/lib/same";
import { ToTop } from "@/lib/toTop";
import { useMinute } from "@/lib/useMinute";
import { LeadChatLink } from "./LeadChatLink";
import { leadKeys, useLeadsAcross } from "@/nebula/useLeads";
import type { LeadEntry } from "@shared/nebula/leadChat";
import { Sheet, type SheetAction } from "./Sheet";
import { haptic } from "@/lib/haptics";
import { C, R, T, TAP } from "@/theme";

/** A thread's row, with the piece of work it's of. */
type Row = HostThread & { item: OfItem };
type Lead = { hostId: string; hostName: string; lead: LeadEntry };
type Section = {
  key: string;
  group: ProjectGroup;
  /** The project's first section: its header goes above it. */
  first: boolean;
  /** The machine this section is for, when the project is on several. */
  machine: MachineBlock<Row, Lead>["machine"];
  waiting: number;
  /** All its threads (shown or not). */
  total: number;
  folded: boolean;
  more: number;
  data: Row[];
  leads: Lead[];
};

const FOLDED = "observatory.projectsFolded";
type Open = { kind: "menu"; group: ProjectGroup } | { kind: "where"; group: ProjectGroup } | { kind: "remove"; at: Location };

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

export function ProjectList({ title, bottom, head }: { title: string; bottom: number; head?: ReactNode }) {
  // Deferred: a machine's news waits its turn behind a tap or a letter, and
  // drawing the list for it can be put off half way.
  const all = useDeferredValue(useProjectGroups());
  const groups = useMemo(() => all.filter((g) => !g.locations.some((l) => isAssistant({ repo_path: l.path }))), [all]);
  const machines = useDeferredValue(useMachines());
  const hosts = useApp((s) => s.hosts);
  const focus = useApp((s) => s.focus);
  const [query, setQuery] = useState("");
  const [pulling, setPulling] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const [held, setHeld] = useState<Row | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [showAll, setShowAll] = useState<ReadonlySet<string>>(new Set());
  const [allMenu, setAllMenu] = useState(false);
  useEffect(() => {
    void AsyncStorage.getItem(FOLDED).then((raw) => setFolded(readFolded(raw)));
  }, []);
  const fold = (next: Set<string>) => {
    layoutNext();
    yours();
    setFolded(next);
    void AsyncStorage.setItem(FOLDED, JSON.stringify([...next])).catch(() => {});
  };
  const list = useRef<SectionList<Row, Section>>(null);
  const later = (next: Open) => setTimeout(() => setOpen(next), 350);
  /** The machine's own name, as Copy link and notifications say it. */
  const machineName = (id: string) => hosts.find((h) => h.id === id)?.machine ?? hosts.find((h) => h.id === id)?.name;

  const leads = useDeferredValue(useLeadsAcross());
  const foldWork = useFoldRows(machines);
  // On screen: what it only shows there waits until it is.
  const shown = useIsFocused();
  const now = useMinute(shown);
  useItemPrs(machines, shown);
  // A project that says what it said is the one it was, and all of them the
  // same list: then nothing below is drawn.
  const kept = useRef<readonly Section[]>([]);
  const made = useMemo(() => {
    const q = query.trim();
    const hide = leadKeys(leads);
    const made = groups
      .flatMap((group): Section[] => {
        const each = groupThreads(group.locations, machines).filter((r) => !hide.has(r.key));
        // One row per piece of work (S161), found by any of its threads.
        const all = foldWork(each);
        const hits = q ? new Set(each.filter((r) => matches(r, q)).map((r) => r.agent.id + r.hostId)) : null;
        const found = hits ? all.filter((r) => r.item.members.some((t) => hits.has(t.id + r.hostId))) : all;
        const collapsed = isCollapsed(folded, group);
        const chats: Lead[] = group.locations.flatMap((l) =>
          (leads[l.hostId] ?? []).filter((x) => x.projectId === l.projectId).map((lead) => ({ hostId: l.hostId, hostName: l.hostName, lead })),
        );
        const folds = collapsed && !q;
        const waiting = all.filter((r) => needsYou(r.agent)).length;
        return machineBlocks(group.locations, folds ? [] : found, q || folds ? [] : chats).map(({ machine, leads, rows }, i) => {
          const key = machine ? `${group.key}@${machine.hostId}` : group.key;
          const { rows: data, more } = visibleRows(rows, { collapsed, searching: !!q, showAll: showAll.has(key) });
          return { key, group, first: i === 0, machine, waiting, total: all.length, folded: folds, more, data, leads };
        });
      })
      .filter((s) => !q || s.data.length > 0 || words(q).every((w) => s.group.name.toLowerCase().includes(w)));
    return (kept.current = keepEach(kept.current, made, (s) => s.key)) as Section[];
  }, [groups, machines, query, leads, folded, showAll, foldWork]);

  // A project just added, or opened from elsewhere: scroll to it once it's
  // in the list (once its machine's projects have come), mark it a while.
  // A project joining or leaving the list: the rows close up or make room.
  // Not for each keystroke of a search, nor while the tab is out of sight, nor
  // under your finger (steady.ts).
  const { rows: sections, yours, list: steady } = useSteady(made, made.map((x) => `${x.key}:${x.data.map((r) => r.key).join(",")}`).join(" "), !query.trim() && shown);
  const focusAt = focus ? sections.findIndex((x) => x.first && x.group.locations.some((l) => l.hostId === focus.hostId && l.projectId === focus.projectId)) : -1;
  const focusKey = focusAt >= 0 ? sections[focusAt].group.key : null;
  const toFocus = useCallback(() => {
    if (focusAt >= 0) list.current?.scrollToLocation({ sectionIndex: focusAt, itemIndex: 0, viewOffset: 40, animated: true });
  }, [focusAt]);
  useEffect(() => {
    const t = setTimeout(toFocus, 300);
    return () => clearTimeout(t);
  }, [toFocus]);
  useEffect(() => {
    if (!focus) return;
    // Never shown (the machine didn't answer): let it go in a while anyway.
    const t = setTimeout(() => setApp({ focus: null }), focusKey ? 6_000 : 30_000);
    return () => clearTimeout(t);
  }, [focus, focusKey]);

  const onRefresh = useCallback(async () => {
    setPulling(true);
    haptic.press();
    forgetOrigins();
    await Promise.all(hosts.map((h) => refreshHost(h.id).catch(() => {})));
    setTimeout(() => setPulling(false), 400);
  }, [hosts]);

  /** The paired machines this project isn't on yet. */
  const elsewhere = (g: ProjectGroup) => hosts.filter((h) => !g.locations.some((l) => l.hostId === h.id));
  const addOn = (g: ProjectGroup, hostId: string) => g.source && router.push({ pathname: "/add", params: { clone: g.source, host: hostId } });
  const several = (g: ProjectGroup, l: Location) => (g.locations.filter((o) => o.hostId === l.hostId).length > 1 ? ` (${l.name})` : "");

  /** New task in it, on its first machine reached (New task can change it). */
  const startIn = useCallback((g: ProjectGroup) => {
    const at = g.locations.find((l) => l.online) ?? g.locations[0];
    router.push({ pathname: "/new", params: { project: at.projectId, host: at.hostId } });
  }, []);

  const menu = (g: ProjectGroup): SheetAction[][] => {
    const others = elsewhere(g);
    return [
      // S95: its settings, on its first machine reached (the page switches).
      [{ label: "New task here", onPress: () => startIn(g) }, { label: "Settings", onPress: () => router.push(projectSettingsHref(g)) }],
      g.locations.map((l) => ({
        label: `Terminal on ${l.hostName}${several(g, l)}`,
        detail: l.online ? undefined : "not reached",
        onPress: () =>
          l.online ? void openShellAt({ hostId: l.hostId, hostName: l.hostName, where: { project: l.projectId } }) : toast(`Can't reach ${l.hostName} now`),
      })),
      g.source && others.length
        ? [
            {
              label: "Add to another machine…",
              detail: others.length === 1 ? others[0].name : undefined,
              onPress: () => (others.length === 1 ? addOn(g, others[0].id) : later({ kind: "where", group: g })),
            },
          ]
        : [],
      g.locations.map((l) => ({ label: `Remove from ${l.hostName}${several(g, l)}`, destructive: true, onPress: () => later({ kind: "remove", at: l }) })),
    ];
  };

  const remove = async (at: Location) => {
    try {
      await conn(at.hostId).request("RemoveProject", { id: at.projectId });
      haptic.ok();
      toast(`Removed ${at.name} from ${at.hostName}`);
    } catch (e) {
      haptic.warn();
      toast(errText(e));
    }
  };

  const openThread = useCallback((r: HostThread) => {
    haptic.tap();
    router.push(threadHref(r.hostId, r.agent.id));
  }, []);

  const onHold = useCallback((r: Row) => {
    haptic.heavy();
    setHeld(r);
  }, []);
  // Through a ref: folding goes by what's folded now, and the headers keep
  // the same handler.
  const foldRef = useRef((_: ProjectGroup, __: boolean) => {});
  foldRef.current = (g, shut) => fold(setCollapsed(folded, g, shut));
  const onFold = useCallback((g: ProjectGroup, shut: boolean) => foldRef.current(g, shut), []);
  const onMenu = useCallback((group: ProjectGroup) => setOpen({ kind: "menu", group }), []);

  const onMore = useCallback((key: string) => {
    haptic.tap();
    layoutNext();
    yours();
    setShowAll((s) => new Set(s).add(key));
  }, []);

  const away = machines.filter((m) => !m.online).map((m) => m.name);
  const awayNames = away.join(" and ");
  const anyLoaded = machines.some((m) => m.world.loaded);

  const searching = !!query.trim();
  const focusNote = focusKey && focus ? focus.note : null;
  // Kept as it is while what it shows is: the sheets below, or a machine's
  // news that changes no row, leave it be.
  const shownList = useMemo(
    () => (
      <SectionList
        ref={list}
        {...steady}
        // The dev web build's list never renders past its first batch: all at once there.
        initialNumToRender={Platform.OS === "web" ? 1000 : undefined}
        // Not laid out yet: jump near it by the rows' average height, then again.
        onScrollToIndexFailed={(info) => {
          list.current?.getScrollResponder()?.scrollTo({ y: info.averageItemLength * info.index, animated: false });
          setTimeout(toFocus, 250);
        }}
        sections={sections}
        keyExtractor={(r) => r.key}
        stickySectionHeadersEnabled={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: bottom }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={C.muted} />}
        ListHeaderComponent={
          <View style={styles.top}>
            <TabHeader
              title={title}
              right={
                groups.length ? (
                  <MoreButton label="Projects: actions" onPress={() => setAllMenu(true)} />
                ) : null
              }
            />
            {head}
            <TextInput
              selectionColor={C.accent}
              value={query}
              onChangeText={setQuery}
              placeholder="Search projects and threads"
              placeholderTextColor={C.faint}
              style={styles.search}
              clearButtonMode="while-editing"
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              accessibilityLabel="Search projects and threads"
            />
          </View>
        }
        renderSectionHeader={({ section }) => <Head section={section} fixed={searching} note={section.first && section.group.key === focusKey ? focusNote : null} onFold={onFold} onMenu={onMenu} />}
        renderItem={({ item, section, index }) => <Line row={item} now={now} first={index === 0} last={index === section.data.length - 1} onOpen={openThread} onHold={onHold} yours={yours} />}
        renderSectionFooter={({ section }) => <Foot section={section} searching={searching} onMore={onMore} onStart={startIn} />}
        ListEmptyComponent={
          query ? (
            <Text style={styles.none}>Nothing matches.</Text>
          ) : anyLoaded ? (
            <View style={styles.noProjects}>
              <Empty glyph="folder" title="No projects yet" body="Add a folder, clone a repository or start a new one on any of your machines." action="Add a project" onAction={() => router.push("/add")} />
            </View>
          ) : (
            <Reaching rows={6} label="Connecting" />
          )
        }
        ListFooterComponent={
          away.length && anyLoaded ? (
            <Text style={styles.note}>
              {awayNames} {away.length === 1 ? "isn't" : "aren't"} reached now, so {away.length === 1 ? "its" : "their"} projects are as last seen.
            </Text>
          ) : undefined
        }
      />
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sections, steady.maintainVisibleContentPosition, now, query, pulling, onRefresh, title, head, bottom, groups.length > 0, anyLoaded, awayNames, focusKey, focusNote, toFocus],
  );

  return (
    <>
      <ToTop list={list} />
      {shownList}
      <Sheet
        open={allMenu}
        title="Projects"
        onClose={() => setAllMenu(false)}
        groups={[
          [
            { label: "Collapse all", onPress: () => fold(setAll(groups, true)) },
            { label: "Expand all", onPress: () => (fold(setAll(groups, false)), setShowAll(new Set())) },
          ],
        ]}
      />
      <Sheet open={open?.kind === "menu"} title={open?.kind === "menu" ? open.group.name : undefined} onClose={() => setOpen(null)} groups={open?.kind === "menu" ? menu(open.group) : []} />
      <Sheet
        open={open?.kind === "where"}
        title={open?.kind === "where" ? `Add ${open.group.name} to` : undefined}
        onClose={() => setOpen(null)}
        groups={open?.kind === "where" ? [elsewhere(open.group).map((h) => ({ label: h.name, onPress: () => addOn(open.group, h.id) }))] : []}
      />
      <Sheet
        open={open?.kind === "remove"}
        title={open?.kind === "remove" ? `Remove ${open.at.name} from ${open.at.hostName}?` : undefined}
        onClose={() => setOpen(null)}
        groups={open?.kind === "remove" ? [[{ label: "Remove", destructive: true, onPress: () => void remove(open.at) }]] : []}
      >
        {open?.kind === "remove" ? <Text style={styles.ask}>Its folder stays where it is, and its threads on {open.at.hostName} go with it. You can add the folder again later.</Text> : null}
      </Sheet>
      <Sheet
        open={!!held}
        title={held ? `${held.agent.name} · ${held.hostName}` : undefined}
        groups={held ? threadActions(held.hostId, held.item.lead, { here: "list", whole: held.item.members, machine: machineName(held.hostId) }) : []}
        onClose={() => setHeld(null)}
      />
    </>
  );
}

/** What's over a project's threads on a machine: the project's header, the
 *  machine's name where it's on several, and its lead's chat. */
const Head = memo(function Head({ section, fixed, note, onFold, onMenu }: { section: Section; fixed: boolean; note: string | null; onFold(g: ProjectGroup, shut: boolean): void; onMenu(g: ProjectGroup): void }) {
  return (
    <>
      {section.first ? <ProjectHead group={section.group} folded={section.folded} total={section.total} waiting={section.waiting} fixed={fixed} note={note} onFold={onFold} onMenu={onMenu} /> : null}
      {section.machine ? (
        <Text style={[styles.machine, !section.first && styles.machineNext]} accessibilityRole="header">
          {section.machine.name}
          {section.machine.online ? null : <Text style={styles.machineOff}> · not reached</Text>}
        </Text>
      ) : null}
      {section.leads.map((c) => (
        <View key={`${c.hostId}/${c.lead.agentId}`} style={styles.chat}>
          <LeadChatLink hostId={c.hostId} lead={c.lead} />
        </View>
      ))}
    </>
  );
});

/** Under them: the rest of a long one, or a way to start where there are none. */
const Foot = memo(function Foot({ section, searching, onMore, onStart }: { section: Section; searching: boolean; onMore(key: string): void; onStart(g: ProjectGroup): void }) {
  if (section.more > 0)
    return (
      <Pressable onPress={() => onMore(section.key)} accessibilityRole="button" style={({ pressed }) => [styles.showMore, pressed && styles.held]}>
        <Text style={styles.link}>Show {section.more} more</Text>
      </Pressable>
    );
  if (section.folded || section.machine || section.data.length) return null;
  return (
    <View style={styles.noneRow}>
      <Text style={styles.none}>No threads yet</Text>
      {searching ? null : (
        <Pressable onPress={() => onStart(section.group)} accessibilityRole="button" style={({ pressed }) => [styles.start, pressed && styles.held]}>
          <Text style={styles.link}>Start a task</Text>
        </Pressable>
      )}
    </View>
  );
});

/** A thread's row in its project's card. Compared by value: every event
 *  works the rows out afresh, and most say what they said. */
const Line = memo(function Line({ row, now, first, last, onOpen, onHold, yours }: { row: Row; now: number; first: boolean; last: boolean; onOpen(r: Row): void; onHold(r: Row): void; /** Told as a swipe takes it from the list. */ yours(): void }) {
  const swipes = rowSwipes(row.hostId, row.item.lead, row.item.members, yours);
  return (
    <RowCard first={first} last={last}>
      <SwipeRow swipes={swipes}>
        <ThreadRow row={row} now={now} of={row.item} hostId={row.hostId} onPress={() => onOpen(row)} onLongPress={() => onHold(row)} swipes={swipes} />
      </SwipeRow>
    </RowCard>
  );
}, sameProps);

export const listStyles = StyleSheet.create({
  none: { color: C.faint, fontSize: T.small, paddingHorizontal: 20, paddingVertical: 8 },
  search: { backgroundColor: C.raised, color: C.text, borderRadius: R.row, paddingHorizontal: 14, minHeight: TAP, fontSize: T.body },
});

const styles = StyleSheet.create({
  ...listStyles,
  top: { paddingHorizontal: 16, paddingBottom: 6, gap: 10 },
  machine: { color: C.muted, fontSize: T.note, fontWeight: "700", paddingHorizontal: 20, paddingTop: 2, paddingBottom: 6 },
  machineNext: { paddingTop: 16 },
  machineOff: { color: C.faint, fontWeight: "400" },
  chat: { marginBottom: 8 },
  showMore: { alignSelf: "flex-start", paddingHorizontal: 20, minHeight: TAP, justifyContent: "center" },
  start: { minHeight: TAP, justifyContent: "center", paddingHorizontal: 20 },
  held: { opacity: 0.6 },
  noneRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  link: { color: C.accent, fontSize: T.small },
  noProjects: { paddingTop: 40 },
  note: { color: C.faint, fontSize: T.note, lineHeight: 18, paddingHorizontal: 20, paddingTop: 16 },
  ask: { color: C.text, fontSize: T.body, lineHeight: 22, paddingHorizontal: 6, marginBottom: 14 },
});
