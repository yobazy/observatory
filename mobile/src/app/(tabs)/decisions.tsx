// Decisions (S83), the second tab: every open decision on every paired
// machine in one list, answered in place card after card without opening
// threads, as the desktop's Decisions (⌥⌘J) does and by its rules
// (waiting.ts, shared): a reply whose card asks you, with its lettered
// options and a Send each; a thread stopped on a prompt in its terminal,
// with its buttons and Type into terminal. In the desktop's order (prompts
// first, then the newest). An answered card goes and the next
// moves up; swiped (or ⋯ › Put away) it stays away on this phone. All clear
// (S82) when the list empties. Pull to read them again.
import { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, Platform, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useIsFocused } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TOP_PET } from "@shared/nebula/leadChat";
import { answered, putAway, recheck, setShown, useDecisions, type Decision } from "@/nebula/decisions";
import { useApp } from "@/nebula/store";
import { refreshHost } from "@/nebula/client";
import { useProjectGroups } from "@/nebula/fleet";
import { useLeadsAcross } from "@/nebula/useLeads";
import { threadActions } from "@/nebula/threadActions";
import { DecisionCard } from "@/components/DecisionCard";
import { ProjectMark, type MarkPlace } from "@/components/ProjectMark";
import { OfflineBar } from "@/components/OfflineBar";
import { Sheet } from "@/components/Sheet";
import { TabHeader } from "@/components/TabHeader";
import { TAB_BAR_HEIGHT } from "@/components/TabBar";
import { AllClearMoment } from "@/components/Moments";
import { RollingCount, Skeleton } from "@/components/Motion";
import { listStyles } from "@/components/ProjectList";
import { useLayoutOnChange } from "@/lib/motion";
import { haptic } from "@/lib/haptics";
import { C } from "@/theme";

/** While the tab is open, the waits' ages move on this often. */
const AGES_MS = 60_000;

export default function Decisions() {
  const { list, ready, reached } = useDecisions();
  const hosts = useApp((s) => s.hosts);
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const [pulling, setPulling] = useState(false);
  const [held, setHeld] = useState<Decision | null>(null);
  const [now, setNow] = useState(() => Date.now());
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

  const groups = useProjectGroups();
  const placesOf = useMemo(() => {
    const m = new Map<string, { name: string; places: MarkPlace[] }>();
    for (const g of groups) {
      const v = { name: g.name, places: g.locations.map((l) => ({ hostId: l.hostId, path: l.path })) };
      for (const l of g.locations) m.set(`${l.hostId}\n${l.projectId}`, v);
    }
    return m;
  }, [groups]);
  const leads = useLeadsAcross();
  const pet = hosts.flatMap((h) => (leads[h.id] ?? []).filter((l) => l.projectId === null))[0]?.pet ?? TOP_PET;
  useLayoutOnChange(list.map((d) => d.id).join("\n"));

  const onRefresh = useCallback(async () => {
    setPulling(true);
    haptic.press();
    await Promise.all(hosts.map((h) => refreshHost(h.id).catch(() => {})));
    recheck();
    setTimeout(() => setPulling(false), 400);
  }, [hosts]);

  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <OfflineBar />
      <FlatList
        data={list}
        keyExtractor={(d) => d.id}
        initialNumToRender={Platform.OS === "web" ? 1000 : 6}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ paddingBottom: TAB_BAR_HEIGHT + 40 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={C.muted} />}
        ListHeaderComponent={
          <View style={styles.top}>
            <TabHeader title="Decisions" right={list.length ? <RollingCount value={list.length} style={styles.count} /> : undefined} />
            <AllClearMoment needs={list.length} reached={reached} pet={pet} />
          </View>
        }
        renderItem={({ item }) => {
          const p = item.project && placesOf.get(`${item.hostId}\n${item.project.id}`);
          return (
            <DecisionCard
              d={item}
              now={now}
              machine={many ? item.hostName : undefined}
              mark={p ? <ProjectMark name={p.name} places={p.places} size={18} /> : undefined}
              onMore={() => {
                haptic.tap();
                setHeld(item);
              }}
              onAnswered={() => answered(item)}
              onPutAway={() => putAway(item)}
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

const styles = StyleSheet.create({
  top: { paddingHorizontal: 16, paddingBottom: 10, gap: 10 },
  count: { color: C.waiting, fontSize: 22, fontWeight: "700", paddingHorizontal: 6, fontVariant: ["tabular-nums"] },
  calm: { paddingTop: 40, alignItems: "center", gap: 6, paddingHorizontal: 24 },
  calmTitle: { color: C.text, fontSize: 18, fontWeight: "600" },
});
