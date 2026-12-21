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
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { isCollapsed, readFolded, setAll, setCollapsed, visibleRows } from "@/nebula/collapse";
import { TabHeader } from "./TabHeader";
import { layoutNext, useLayoutOnChange } from "@/lib/motion";
import { useIsFocused } from "expo-router";
import { Platform, Pressable, RefreshControl, SectionList, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import type { Agent } from "@shared/nebula/types";
import { groupThreads, type HostThread } from "@shared/nebula/projectThreads";
import { setApp, useApp } from "@/nebula/store";
import { conn, errText, refreshHost } from "@/nebula/client";
import { forgetOrigins, useMachines, useProjectGroups } from "@/nebula/fleet";
import { machineBlocks, type MachineBlock } from "@/nebula/machineBlocks";
import type { Location, ProjectGroup } from "@/nebula/projectGroups";
import { matches, needsYou } from "@/nebula/home";
import { channelHref, projectSettingsHref, threadHref } from "@/nebula/routes";
import { isAssistant } from "@shared/nebula/assistant";
import { threadActions } from "@/nebula/threadActions";
import { openShellAt } from "@/nebula/shellNav";
import { toast } from "@/nebula/toast";
import { ThreadRow } from "./ThreadRow";
import { ProjectMark } from "./ProjectMark";
import { LeadChatLink } from "./LeadChatLink";
import { leadKeys, useLeadsAcross } from "@/nebula/useLeads";
import type { LeadEntry } from "@shared/nebula/leadChat";
import { Sheet, type SheetAction } from "./Sheet";
import { haptic } from "@/lib/haptics";
import { C, R, T } from "@/theme";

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
  const all = useProjectGroups();
  const groups = useMemo(() => all.filter((g) => !g.locations.some((l) => isAssistant({ repo_path: l.path }))), [all]);
  const machines = useMachines();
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
    setFolded(next);
    void AsyncStorage.setItem(FOLDED, JSON.stringify([...next])).catch(() => {});
  };
  const list = useRef<SectionList<Row, Section>>(null);
  const later = (next: Open) => setTimeout(() => setOpen(next), 350);
  /** The machine's own name, as Copy link and notifications say it. */
  const machineName = (id: string) => hosts.find((h) => h.id === id)?.machine ?? hosts.find((h) => h.id === id)?.name;

  const leads = useLeadsAcross();
  const foldWork = useFoldRows(machines);
  useItemPrs(machines, useIsFocused());
  const sections: Section[] = useMemo(() => {
    const q = query.trim();
    const hide = leadKeys(leads);
    return groups
      .flatMap((group) => {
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
  }, [groups, machines, query, leads, folded, showAll, foldWork]);

  // A project just added, or opened from elsewhere: scroll to it once it's
  // in the list (once its machine's projects have come), mark it a while.
  // A project joining or leaving the list: the rows close up or make room.
  // Not for each keystroke of a search, nor while the tab is out of sight.
  const shown = useIsFocused();
  useLayoutOnChange(sections.map((x) => `${x.key}:${x.data?.length ?? 0}`).join(" "), !query.trim() && shown);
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
  const startIn = (g: ProjectGroup) => {
    const at = g.locations.find((l) => l.online) ?? g.locations[0];
    router.push({ pathname: "/new", params: { project: at.projectId, host: at.hostId } });
  };

  const menu = (g: ProjectGroup): SheetAction[][] => {
    const others = elsewhere(g);
    return [
      // S95: its settings, on its first machine reached (the page switches).
      [{ label: "New task here", onPress: () => startIn(g) }, { label: "Settings", detail: "›", onPress: () => router.push(projectSettingsHref(g)) }],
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

  const away = machines.filter((m) => !m.online);
  const anyLoaded = machines.some((m) => m.world.loaded);

  return (
    <>
      <SectionList
        ref={list}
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
                  <Pressable onPress={() => setAllMenu(true)} hitSlop={12} accessibilityLabel="Projects: actions" style={styles.more}>
                    <Text style={styles.moreText}>⋯</Text>
                  </Pressable>
                ) : null
              }
            />
            {head}
            <TextInput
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
        renderSectionHeader={({ section }) => {
          const marked = section.group.key === focusKey;
          return (
            <>
            {section.first ? (
              <Pressable
                onPress={() => {
                  haptic.tap();
                  router.push(channelHref(section.group.key));
                }}
                accessibilityRole="button"
                accessibilityLabel={`${section.group.name}, ${section.total} ${section.total === 1 ? "thread" : "threads"}${section.waiting ? `, ${section.waiting} waiting` : ""}. Open its chat, tasks and notes`}
                // A row held darkens, as the desktop's rows do.
                style={({ pressed }) => [styles.sectionHead, pressed && { backgroundColor: C.press }]}
              >
                <Pressable
                  onPress={() => {
                    haptic.tap();
                    fold(setCollapsed(folded, section.group, !section.folded));
                  }}
                  disabled={!!query.trim()}
                  hitSlop={{ top: 14, bottom: 14, left: 16, right: 8 }}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: !section.folded }}
                  accessibilityLabel={`${section.folded ? "Expand" : "Collapse"} ${section.group.name}`}
                >
                  <Text style={styles.chev}>{section.folded ? "›" : "⌄"}</Text>
                </Pressable>
                <ProjectMark name={section.group.name} places={section.group.locations.map((l) => ({ hostId: l.hostId, path: l.path }))} size={30} />
                <View style={styles.titleCol}>
                  <View style={styles.titleRow}>
                    <Text style={[styles.sectionTitle, marked && { color: C.accent }]} numberOfLines={1}>
                      {section.group.name}
                    </Text>
                    {marked && focus ? <Text style={styles.added}>{focus.note}</Text> : null}
                    {section.waiting ? <Text style={styles.badge}>{section.waiting}</Text> : null}
                    {section.folded && section.total ? <Text style={styles.count}>{section.total}</Text> : null}
                  </View>
                  <Text style={styles.places} numberOfLines={1} accessibilityLabel={`On ${section.group.locations.map((l) => `${l.hostName}${l.online ? "" : ", not reached"}`).join(" and ")}`}>
                    {section.group.locations.map((l, i) => (
                      <Text key={`${l.hostId}-${l.projectId}`} style={!l.online && styles.off}>
                        {i ? " · " : ""}
                        {l.hostName}
                      </Text>
                    ))}
                  </Text>
                </View>
                <Pressable onPress={() => setOpen({ kind: "menu", group: section.group })} hitSlop={12} accessibilityLabel={`${section.group.name}: actions`} style={styles.more}>
                  <Text style={styles.moreText}>⋯</Text>
                </Pressable>
              </Pressable>
            ) : null}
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
        }}
        renderItem={({ item, section, index }) => (
          <View style={[styles.card, index === 0 && styles.cardTop, index === section.data.length - 1 && styles.cardBottom]}>
            {index > 0 && <View style={styles.sep} />}
            <ThreadRow
              row={item}
              of={item.item}
              hostId={item.hostId}
              onPress={() => openThread(item)}
              onLongPress={() => {
                haptic.heavy();
                setHeld(item);
              }}
            />
          </View>
        )}
        renderSectionFooter={({ section }) =>
          section.more > 0 ? (
            <Pressable
              onPress={() => {
                haptic.tap();
                layoutNext();
                setShowAll((s) => new Set(s).add(section.key));
              }}
              accessibilityRole="button"
              style={styles.showMore}
              hitSlop={6}
            >
              <Text style={styles.link}>Show {section.more} more</Text>
            </Pressable>
          ) : section.folded || section.machine ? null : section.data.length === 0 ? (
            <View style={styles.noneRow}>
              <Text style={styles.none}>No threads yet</Text>
              {!query && (
                <Pressable onPress={() => startIn(section.group)} accessibilityRole="button" hitSlop={6}>
                  <Text style={styles.link}>Start a task</Text>
                </Pressable>
              )}
            </View>
          ) : null
        }
        ListEmptyComponent={
          query ? (
            <Text style={styles.none}>Nothing matches.</Text>
          ) : anyLoaded ? (
            <View style={styles.noProjects}>
              <Text style={styles.none}>No projects on your machines yet.</Text>
              <Pressable onPress={() => router.push("/add")} style={styles.addBtn} accessibilityRole="button">
                <Text style={styles.addText}>Add a project</Text>
              </Pressable>
            </View>
          ) : (
            <Text style={styles.none}>Connecting…</Text>
          )
        }
        ListFooterComponent={
          away.length && anyLoaded ? (
            <Text style={styles.note}>
              {away.map((m) => m.name).join(" and ")} {away.length === 1 ? "isn't" : "aren't"} reached now, so {away.length === 1 ? "its" : "their"} projects are as last seen.
            </Text>
          ) : undefined
        }
      />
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
        groups={held ? threadActions(held.hostId, held.agent as Agent, { here: "list", whole: held.item.members, machine: machineName(held.hostId) }) : []}
        onClose={() => setHeld(null)}
      />
    </>
  );
}

export const listStyles = StyleSheet.create({
  card: { marginHorizontal: 16, backgroundColor: C.panel },
  cardTop: { borderTopLeftRadius: R.card, borderTopRightRadius: R.card },
  cardBottom: { borderBottomLeftRadius: R.card, borderBottomRightRadius: R.card, overflow: "hidden" },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 38 },
  badge: { color: C.accentInk, backgroundColor: C.waiting, fontSize: 12, fontWeight: "700", borderRadius: 9, overflow: "hidden", minWidth: 18, textAlign: "center", paddingHorizontal: 5 },
  none: { color: C.faint, fontSize: 14, paddingHorizontal: 20, paddingVertical: 8 },
  search: { backgroundColor: C.raised, color: C.text, borderRadius: 10, paddingHorizontal: 12, minHeight: 38, fontSize: 16 },
});

const styles = StyleSheet.create({
  ...listStyles,
  top: { paddingHorizontal: 16, paddingBottom: 6, gap: 10 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 8 },
  titleCol: { flex: 1, gap: 2 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  sectionTitle: { color: C.text, fontSize: 17, fontWeight: "700", flexShrink: 1 },
  places: { color: C.muted, fontSize: 13 },
  off: { color: C.idle, opacity: 0.6 },
  more: { paddingLeft: 8 },
  moreText: { color: C.muted, fontSize: 20, lineHeight: 20 },
  machine: { color: C.muted, fontSize: T.note, fontWeight: "700", paddingHorizontal: 20, paddingTop: 2, paddingBottom: 6 },
  machineNext: { paddingTop: 16 },
  machineOff: { color: C.faint, fontWeight: "400" },
  chat: { marginBottom: 8 },
  chev: { color: C.faint, fontSize: T.chevron, width: 14, textAlign: "center" },
  count: { color: C.muted, fontSize: 12, fontWeight: "700", backgroundColor: C.raised, borderRadius: 9, overflow: "hidden", minWidth: 18, textAlign: "center", paddingHorizontal: 5 },
  showMore: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4 },
  noneRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingRight: 20 },
  link: { color: C.accent, fontSize: 14 },
  added: { color: C.accentInk, backgroundColor: C.accent, fontSize: T.tiny, fontWeight: "700", borderRadius: 6, overflow: "hidden", paddingHorizontal: 6, paddingVertical: 1 },
  noProjects: { alignItems: "flex-start", gap: 6 },
  addBtn: { marginHorizontal: 20, backgroundColor: C.accent, borderRadius: R.pill, paddingHorizontal: 20, paddingVertical: 10 },
  addText: { color: C.accentInk, fontSize: 16, fontWeight: "700" },
  note: { color: C.faint, fontSize: 13, lineHeight: 18, paddingHorizontal: 20, paddingTop: 16 },
  ask: { color: C.text, fontSize: 16, lineHeight: 22, paddingHorizontal: 6, marginBottom: 14 },
});
