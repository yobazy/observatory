// Home (S60, S75): what needs you on every machine first, each with the
// question on its screen, then Recent: the threads working or waiting, or
// active in the last day, newest first. Rows say their machine when there's
// more than one. A machine that removed this phone says so here. Pull down
// for fresh worlds.
import { useCallback, useMemo, useState } from "react";
import { Platform, Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from "react-native";
import { router, Stack } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { needsYouAcross, recentThreads, type HostThread } from "@shared/nebula/projectThreads";
import { useApp } from "@/nebula/store";
import { refreshHost } from "@/nebula/client";
import { useMachines } from "@/nebula/fleet";
import { useQuestions } from "@/nebula/useQuestions";
import { threadActions } from "@/nebula/threadActions";
import { threadHref } from "@/nebula/routes";
import { ThreadRow } from "@/components/ThreadRow";
import { OfflineBar } from "@/components/OfflineBar";
import { Sheet } from "@/components/Sheet";
import { Empty, Unpaired } from "@/components/Empty";
import { PushOffer } from "@/components/HomeHead";
import { UsageLine } from "@/components/UsageLine";
import { listStyles } from "@/components/ProjectList";
import { C } from "@/theme";
import { haptic } from "@/lib/haptics";
import { useNow } from "@/lib/useNow";

type Section = { key: "needs" | "recent"; title: string; data: HostThread[] };

export default function Home() {
  const hosts = useApp((s) => s.hosts);
  const live = useApp((s) => s.live);
  const booted = useApp((s) => s.booted);
  const machines = useMachines();
  const insets = useSafeAreaInsets();
  const now = useNow(null);
  const [pulling, setPulling] = useState(false);
  const [held, setHeld] = useState<HostThread | null>(null);
  const [menu, setMenu] = useState(false);
  const many = hosts.length > 1;

  const needs = useMemo(() => needsYouAcross(machines), [machines]);
  const recent = useMemo(() => {
    const waiting = new Set(needs.map((r) => r.key));
    return recentThreads(machines, now).filter((r) => !waiting.has(r.key));
  }, [machines, needs, now]);
  const questions = useQuestions(needs);
  const sections: Section[] = useMemo(
    () => [...(needs.length ? [{ key: "needs" as const, title: "Needs you", data: needs }] : []), ...(recent.length ? [{ key: "recent" as const, title: "Recent", data: recent }] : [])],
    [needs, recent],
  );
  const revoked = hosts.filter((h) => live[h.id]?.socket === "revoked");
  const loaded = machines.some((m) => m.world.loaded);

  const onRefresh = useCallback(async () => {
    setPulling(true);
    haptic.press();
    await Promise.all(hosts.map((h) => refreshHost(h.id).catch(() => {})));
    setTimeout(() => setPulling(false), 400);
  }, [hosts]);

  const header = (
    <Stack.Screen
      options={{
        headerLeft: () =>
          hosts.length ? (
            <Pressable onPress={() => router.push("/projects")} hitSlop={10} accessibilityRole="button" style={styles.headBtn}>
              <Text style={styles.headText}>Projects</Text>
            </Pressable>
          ) : null,
        headerRight: () =>
          hosts.length ? (
            <Pressable onPress={() => setMenu(true)} hitSlop={10} accessibilityLabel="New task or project" style={styles.headBtn}>
              <Text style={styles.plusText}>＋</Text>
            </Pressable>
          ) : null,
      }}
    />
  );

  if (booted && !hosts.length)
    return (
      <>
        {header}
        <Empty title="Pair a machine" body="Run `observatory pair` on the machine that runs your agents, then open its link here or type its code." action="Pair" onAction={() => router.push("/pair")} />
      </>
    );
  if (hosts.length && revoked.length === hosts.length)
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
        initialNumToRender={Platform.OS === "web" ? 1000 : undefined}
        sections={sections}
        keyExtractor={(r) => r.key}
        contentInsetAdjustmentBehavior="automatic"
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={C.muted} />}
        ListHeaderComponent={
          <View style={styles.top}>
            <Pressable onPress={() => router.push("/hosts")} accessibilityRole="button" style={styles.machines} hitSlop={6}>
              <Text style={styles.machinesText} numberOfLines={1}>
                {hosts.length === 1 ? hosts[0].name : `${hosts.length} machines`} ›
              </Text>
            </Pressable>
            <UsageLine />
            {revoked.map((h) => (
              <Pressable key={h.id} onPress={() => router.push("/pair")} style={styles.revoked} accessibilityRole="button">
                <Text style={styles.revokedText} numberOfLines={2}>
                  {h.name} removed this phone. <Text style={{ color: C.accent }}>Pair again</Text>
                </Text>
              </Pressable>
            ))}
            <PushOffer />
          </View>
        }
        renderSectionHeader={({ section }) => (
          <Text style={[styles.sectionTitle, section.key === "needs" && { color: C.waiting }]}>{section.title}</Text>
        )}
        renderItem={({ item, section, index }) => (
          <View style={[listStyles.card, index === 0 && listStyles.cardTop, index === section.data.length - 1 && listStyles.cardBottom]}>
            {index > 0 && <View style={listStyles.sep} />}
            <ThreadRow
              row={item}
              why={section.key === "needs" ? questions[item.key] : undefined}
              showProject
              machine={many ? item.hostName : undefined}
              onPress={() => {
                haptic.tap();
                router.push(threadHref(item.hostId, item.agent.id));
              }}
              onLongPress={() => {
                haptic.heavy();
                setHeld(item);
              }}
            />
          </View>
        )}
        ListEmptyComponent={
          loaded ? (
            <View style={styles.calm}>
              <Text style={styles.calmTitle}>Nothing needs you</Text>
              <Text style={listStyles.none}>No thread has done anything in the last day. Projects has them all.</Text>
            </View>
          ) : (
            <Text style={listStyles.none}>Connecting…</Text>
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
      <Sheet open={!!held} title={held ? `${held.agent.name} · ${held.hostName}` : undefined} groups={held ? threadActions(held.hostId, held.agent, { here: "list" }) : []} onClose={() => setHeld(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  headBtn: { paddingHorizontal: 6 },
  headText: { color: C.accent, fontSize: 17 },
  plusText: { color: C.accent, fontSize: 26, lineHeight: 28 },
  top: { paddingHorizontal: 16, paddingBottom: 6, gap: 10 },
  machines: { alignSelf: "flex-start", paddingHorizontal: 4 },
  machinesText: { color: C.muted, fontSize: 14 },
  sectionTitle: { color: C.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 6 },
  revoked: { backgroundColor: "#3a2430", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  revokedText: { color: C.waiting, fontSize: 14 },
  calm: { paddingTop: 30, alignItems: "center", gap: 4 },
  calmTitle: { color: C.text, fontSize: 18, fontWeight: "600" },
});
