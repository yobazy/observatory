// Home: what needs you first, each with the question on its screen, then
// every project with its threads. Pull down to connect to the daemon afresh;
// search narrows both. The machine's name at the top switches machines; ＋
// starts a task or adds a project, which is then scrolled to and marked;
// Projects lists every machine's projects (S69). A project's ⋯ starts a task
// in it or opens a terminal in one of its checkouts (S71). A project with a
// lead starts with its chat, and the top lead's "All projects" chat sits at
// the top; the leads' own threads aren't listed (S77).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, RefreshControl, SectionList, StyleSheet, Text, TextInput, View } from "react-native";
import { router, Stack } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Agent } from "@shared/nebula/types";
import { setApp, useApp } from "@/nebula/store";
import { buildHome, type ThreadRow as Row } from "@/nebula/home";
import { refresh } from "@/nebula/client";
import { useQuestions } from "@/nebula/useQuestions";
import { threadActions } from "@/nebula/threadActions";
import { checkouts } from "@/nebula/newTask";
import { openShellAt } from "@/nebula/shellNav";
import { ThreadRow } from "@/components/ThreadRow";
import { OfflineBar } from "@/components/OfflineBar";
import { Sheet, type SheetAction } from "@/components/Sheet";
import { Empty, Unpaired } from "@/components/Empty";
import { MachineLine, PushOffer } from "@/components/HomeHead";
import { UsageLine } from "@/components/UsageLine";
import { LeadChatRow } from "@/components/LeadChatRow";
import { useLeadRows, useLeads } from "@/nebula/useLeads";
import { leadIdsOf } from "@/nebula/leads";
import type { LeadEntry } from "@shared/nebula/leadChat";
import { C, R } from "@/theme";
import { haptic } from "@/lib/haptics";
// S80: a thread whose reply asks you to decide waits here, answered in place.
import { useWaitingCards } from "@/nebula/useCards";
import { cardWhy } from "@/nebula/replyCards";
import { CardAnswer } from "@/components/ReplyEntry";

/** Checkouts a project's ⋯ offers a terminal in, so the sheet fits. */
const MAX_CHECKOUTS = 6;

type Section = { key: string; title: string; waiting?: number; data: Row[]; needs?: boolean; lead?: LeadEntry };

export default function Home() {
  const world = useApp((s) => s.world);
  const prefs = useApp((s) => s.prefs);
  const host = useApp((s) => s.host);
  const booted = useApp((s) => s.booted);
  const socket = useApp((s) => s.socket);
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const [pulling, setPulling] = useState(false);
  const [held, setHeld] = useState<Agent | null>(null);
  const [menu, setMenu] = useState(false);
  const [projectMenu, setProjectMenu] = useState<string | null>(null);
  const focus = useApp((s) => s.focus);
  const list = useRef<SectionList<Row, Section>>(null);

  const leads = useLeads();
  const leadRows = useLeadRows(leads);
  const topLead = leads.find((l) => l.projectId === null);
  const hidden = useMemo(() => leadIdsOf(leads), [leads]);
  const cards = useWaitingCards(world.agents, hidden); // S80
  const asking = useMemo(() => new Set(Object.keys(cards)), [cards]);
  const home = useMemo(() => buildHome(world, prefs, query, hidden, asking), [world, prefs, query, hidden, asking]);
  // Only threads at a prompt have a question on screen (S80: a card's waits in its reply).
  const questions = useQuestions(useMemo(() => home.needsYou.map((r) => r.agent).filter((a) => a.status === "needs_feedback"), [home.needsYou]));
  const sections: Section[] = useMemo(
    () => [
      ...(home.needsYou.length ? [{ key: "needs", title: "Needs you", data: home.needsYou, needs: true }] : []),
      ...home.projects.map((p) => ({
        key: p.project.id,
        title: p.project.name,
        waiting: p.waiting,
        data: p.threads,
        lead: leads.find((l) => l.projectId === p.project.id),
      })),
    ],
    [home, leads],
  );

  // A project just added, or opened from Projects: scroll to it once it's in
  // the list (after a switch, once the machine's projects have come), mark it a while.
  const focusAt = focus ? sections.findIndex((x) => x.key === focus.id) : -1;
  const shown = focusAt >= 0;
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
    const t = setTimeout(() => setApp({ focus: null }), shown ? 6_000 : 30_000);
    return () => clearTimeout(t);
  }, [focus, shown]);

  const onRefresh = useCallback(async () => {
    setPulling(true);
    haptic.press();
    await refresh().catch(() => {});
    setTimeout(() => setPulling(false), 400);
  }, []);

  /** A project's ⋯: New task in it, then a terminal in each checkout (main first). */
  const projectActions = (id: string): SheetAction[][] => {
    const trees = checkouts(Object.values(world.worktrees), id).slice(0, MAX_CHECKOUTS);
    return [
      [{ label: "New task", onPress: () => router.push({ pathname: "/new", params: { project: id } }) }],
      host
        ? trees.map((w) => ({
            label: `Terminal in ${w.branch}`,
            detail: w.is_main ? "main checkout" : undefined,
            onPress: () => void openShellAt({ hostId: host.id, hostName: host.name, where: { worktree: w.id } }),
          }))
        : [],
    ];
  };

  const open = useCallback((a: Agent) => {
    haptic.tap();
    router.push(`/thread/${a.id}`);
  }, []);

  // A lead's thread opens as its project's chat (thread/[id].tsx).
  const openChat = (l: LeadEntry) => {
    haptic.tap();
    router.push(`/thread/${l.agentId}`);
  };

  const header = (
    <Stack.Screen
      options={{
        headerLeft: () =>
          host ? (
            <Pressable onPress={() => router.push("/projects")} hitSlop={10} accessibilityRole="button" style={styles.projects}>
              <Text style={styles.projectsText}>Projects</Text>
            </Pressable>
          ) : null,
        headerRight: () =>
          host ? (
            <Pressable onPress={() => setMenu(true)} hitSlop={10} accessibilityLabel="New task or project" style={styles.plus}>
              <Text style={styles.plusText}>＋</Text>
            </Pressable>
          ) : null,
      }}
    />
  );

  if (booted && !host)
    return (
      <>
        {header}
        <Empty title="Pair a machine" body="Run `observatory pair` on the machine that runs your agents, then open its link here or type its code." action="Pair" onAction={() => router.push("/pair")} />
      </>
    );
  if (socket === "revoked")
    return (
      <>
        {header}
        <Unpaired />
      </>
    );

  return (
    <View style={{ flex: 1 }}>
      {header}
      <OfflineBar />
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
        keyExtractor={(r) => r.agent.id}
        contentInsetAdjustmentBehavior="automatic"
        stickySectionHeadersEnabled={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={C.muted} />}
        ListHeaderComponent={
          <View style={styles.searchWrap}>
            <View style={styles.lines}>
              <MachineLine />
              <UsageLine />
            </View>
            <PushOffer />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search threads"
              placeholderTextColor={C.faint}
              style={styles.search}
              clearButtonMode="while-editing"
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              accessibilityLabel="Search threads"
            />
            {topLead && !query ? (
              <View style={styles.topChat}>
                <LeadChatRow lead={topLead} row={leadRows[topLead.agentId]} onPress={() => openChat(topLead)} />
              </View>
            ) : null}
          </View>
        }
        renderSectionHeader={({ section }) => (
          <>
            <View style={styles.sectionHead}>
              <Text style={[styles.sectionTitle, section.needs && { color: C.waiting }, section.key === focus?.id && { color: C.accent }]} numberOfLines={1}>
                {section.title}
              </Text>
              {section.key === focus?.id ? <Text style={styles.added}>{focus.note}</Text> : null}
              {!section.needs && section.waiting ? <Text style={styles.badge}>{section.waiting}</Text> : null}
              {!section.needs ? (
                <Pressable onPress={() => setProjectMenu(section.key)} hitSlop={10} accessibilityLabel={`${section.title}: actions`} style={styles.sectionMore}>
                  <Text style={styles.sectionMoreText}>⋯</Text>
                </Pressable>
              ) : null}
            </View>
            {section.lead ? (
              <View style={styles.chat}>
                <LeadChatRow lead={section.lead} row={leadRows[section.lead.agentId]} onPress={() => openChat(section.lead!)} />
              </View>
            ) : null}
          </>
        )}
        renderItem={({ item, section, index }) => (
          <View style={[styles.card, index === 0 && styles.cardTop, index === section.data.length - 1 && styles.cardBottom]}>
            {index > 0 && <View style={styles.sep} />}
            <ThreadRow
              row={item}
              why={section.needs ? (questions[item.agent.id] ?? (cards[item.agent.id] ? cardWhy(cards[item.agent.id].card) : undefined)) : undefined}
              showProject={section.needs}
              onPress={() => open(item.agent)}
              onLongPress={() => {
                haptic.heavy();
                setHeld(item.agent);
              }}
            />
            {section.needs && cards[item.agent.id] ? <CardAnswer agent={item.agent} n={cards[item.agent.id].n} card={cards[item.agent.id].card} /> : null}
          </View>
        )}
        renderSectionFooter={({ section }) =>
          section.data.length === 0 ? (
            <View style={styles.noneRow}>
              <Text style={styles.none}>No threads yet</Text>
              {!query && (
                <Pressable onPress={() => router.push({ pathname: "/new", params: { project: section.key } })} accessibilityRole="button" hitSlop={6}>
                  <Text style={styles.link}>Start a task</Text>
                </Pressable>
              )}
            </View>
          ) : null
        }
        ListEmptyComponent={
          world.loaded ? (
            query ? (
              <Text style={styles.none}>Nothing matches.</Text>
            ) : (
              <View style={styles.noProjects}>
                <Text style={styles.none}>No projects on {host?.name ?? "this machine"} yet.</Text>
                <Pressable onPress={() => router.push("/add")} style={styles.addBtn} accessibilityRole="button">
                  <Text style={styles.addText}>Add a project</Text>
                </Pressable>
              </View>
            )
          ) : (
            <Text style={styles.none}>{socket === "up" ? "Loading…" : "Connecting…"}</Text>
          )
        }
      />
      <Sheet
        open={menu}
        onClose={() => setMenu(false)}
        groups={[
          [
            { label: "New task", onPress: () => router.push("/new") },
            { label: "Add project", detail: "Folder, clone or new", onPress: () => router.push("/add") },
          ],
        ]}
      />
      <Sheet
        open={!!projectMenu}
        title={projectMenu ? world.projects[projectMenu]?.name : undefined}
        onClose={() => setProjectMenu(null)}
        groups={projectMenu ? projectActions(projectMenu) : []}
      />
      <Sheet open={!!held} title={held?.name} groups={held ? threadActions(held, { here: "list" }) : []} onClose={() => setHeld(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  plus: { paddingHorizontal: 6 },
  projects: { paddingHorizontal: 6 },
  projectsText: { color: C.accent, fontSize: 17 },
  plusText: { color: C.accent, fontSize: 26, lineHeight: 28 },
  lines: { gap: 4 },
  searchWrap: { paddingHorizontal: 16, paddingTop: 0, paddingBottom: 6, gap: 10 },
  search: { backgroundColor: C.raised, color: C.text, borderRadius: 10, paddingHorizontal: 12, height: 38, fontSize: 16 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 6 },
  sectionTitle: { color: C.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6, flexShrink: 1 },
  sectionMore: { marginLeft: "auto", paddingLeft: 8 },
  sectionMoreText: { color: C.muted, fontSize: 18, lineHeight: 18 },
  badge: {
    color: C.accentInk,
    backgroundColor: C.waiting,
    fontSize: 12,
    fontWeight: "700",
    borderRadius: 9,
    overflow: "hidden",
    minWidth: 18,
    textAlign: "center",
    paddingHorizontal: 5,
  },
  card: { marginHorizontal: 16, backgroundColor: C.panel },
  chat: { marginBottom: 8 },
  // The search row's padding is the row's own margin.
  topChat: { marginHorizontal: -16 },
  cardTop: { borderTopLeftRadius: R.card, borderTopRightRadius: R.card },
  cardBottom: { borderBottomLeftRadius: R.card, borderBottomRightRadius: R.card, overflow: "hidden" },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 38 },
  none: { color: C.faint, fontSize: 14, paddingHorizontal: 20, paddingVertical: 8 },
  noneRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingRight: 20 },
  link: { color: C.accent, fontSize: 14 },
  added: { color: C.accentInk, backgroundColor: C.accent, fontSize: 11, fontWeight: "700", borderRadius: 6, overflow: "hidden", paddingHorizontal: 6, paddingVertical: 1 },
  noProjects: { alignItems: "flex-start", gap: 6 },
  addBtn: { marginHorizontal: 20, backgroundColor: C.accent, borderRadius: R.pill, paddingHorizontal: 20, paddingVertical: 10 },
  addText: { color: C.accentInk, fontSize: 16, fontWeight: "700" },
});
