// Home: what needs you first, each with the question on its screen, then
// every project with its threads. Pull down to connect to the daemon afresh;
// search narrows both. The machine's name at the top switches machines.
import { useCallback, useMemo, useState } from "react";
import { Pressable, RefreshControl, SectionList, StyleSheet, Text, TextInput, View } from "react-native";
import { router, Stack } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Agent } from "@shared/nebula/types";
import { useApp } from "@/nebula/store";
import { buildHome, type ThreadRow as Row } from "@/nebula/home";
import { refresh } from "@/nebula/client";
import { useQuestions } from "@/nebula/useQuestions";
import { threadActions } from "@/nebula/threadActions";
import { ThreadRow } from "@/components/ThreadRow";
import { OfflineBar } from "@/components/OfflineBar";
import { Sheet } from "@/components/Sheet";
import { Empty, Unpaired } from "@/components/Empty";
import { C, R } from "@/theme";
import { haptic } from "@/lib/haptics";

type Section = { key: string; title: string; waiting?: number; data: Row[]; needs?: boolean };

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

  const home = useMemo(() => buildHome(world, prefs, query), [world, prefs, query]);
  const questions = useQuestions(useMemo(() => home.needsYou.map((r) => r.agent), [home.needsYou]));
  const sections: Section[] = useMemo(
    () => [
      ...(home.needsYou.length ? [{ key: "needs", title: "Needs you", data: home.needsYou, needs: true }] : []),
      ...home.projects.map((p) => ({ key: p.project.id, title: p.project.name, waiting: p.waiting, data: p.threads })),
    ],
    [home],
  );

  const onRefresh = useCallback(async () => {
    setPulling(true);
    haptic.press();
    await refresh().catch(() => {});
    setTimeout(() => setPulling(false), 400);
  }, []);

  const open = useCallback((a: Agent) => {
    haptic.tap();
    router.push(`/thread/${a.id}`);
  }, []);

  const header = (
    <Stack.Screen
      options={{
        headerLeft: () => (
          <Pressable onPress={() => router.push("/hosts")} hitSlop={10} accessibilityLabel={`Machines. Now ${host?.name ?? "none"}`} style={styles.machine}>
            <View style={[styles.machineDot, { backgroundColor: socket === "up" ? C.done : socket === "connecting" ? C.amber : C.error }]} />
            <Text style={styles.machineName} numberOfLines={1}>
              {host?.name ?? "Machines"}
            </Text>
          </Pressable>
        ),
        headerRight: () =>
          host ? (
            <Pressable onPress={() => router.push("/new")} hitSlop={10} accessibilityLabel="New task" style={styles.plus}>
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
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHead}>
            <Text style={[styles.sectionTitle, section.needs && { color: C.waiting }]} numberOfLines={1}>
              {section.title}
            </Text>
            {!section.needs && section.waiting ? <Text style={styles.badge}>{section.waiting}</Text> : null}
          </View>
        )}
        renderItem={({ item, section, index }) => (
          <View style={[styles.card, index === 0 && styles.cardTop, index === section.data.length - 1 && styles.cardBottom]}>
            {index > 0 && <View style={styles.sep} />}
            <ThreadRow
              row={item}
              why={section.needs ? questions[item.agent.id] : undefined}
              showProject={section.needs}
              onPress={() => open(item.agent)}
              onLongPress={() => {
                haptic.heavy();
                setHeld(item.agent);
              }}
            />
          </View>
        )}
        renderSectionFooter={({ section }) =>
          section.data.length === 0 ? <Text style={styles.none}>No threads yet</Text> : null
        }
        ListEmptyComponent={
          world.loaded ? (
            <Text style={styles.none}>{query ? "Nothing matches." : "No projects on this machine yet."}</Text>
          ) : (
            <Text style={styles.none}>{socket === "up" ? "Loading…" : "Connecting…"}</Text>
          )
        }
      />
      <Sheet open={!!held} title={held?.name} groups={held ? threadActions(held, { here: "list" }) : []} onClose={() => setHeld(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  machine: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 4, maxWidth: 180 },
  machineDot: { width: 8, height: 8, borderRadius: 4 },
  machineName: { color: C.muted, fontSize: 15, fontWeight: "600" },
  plus: { paddingHorizontal: 6 },
  plusText: { color: C.accent, fontSize: 26, lineHeight: 28 },
  searchWrap: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 6 },
  search: { backgroundColor: C.raised, color: C.text, borderRadius: 10, paddingHorizontal: 12, height: 38, fontSize: 16 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 6 },
  sectionTitle: { color: C.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6, flexShrink: 1 },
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
  cardTop: { borderTopLeftRadius: R.card, borderTopRightRadius: R.card },
  cardBottom: { borderBottomLeftRadius: R.card, borderBottomRightRadius: R.card, overflow: "hidden" },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 38 },
  none: { color: C.faint, fontSize: 14, paddingHorizontal: 20, paddingVertical: 8 },
});
