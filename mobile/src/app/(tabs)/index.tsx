// Home (S60, S75, S83): the overview across machines. The usage line, a
// "N decisions waiting" row that opens the Decisions tab (where they're
// answered; S83 moved Needs you and its cards there), then Working (threads
// at work now) and Recent (the rest active in the last day, newest first).
// Rows say their machine when there's more than one. A machine that removed
// this phone says so here. Pull down for fresh worlds. The first tab (S75);
// ＋ is the tab bar's. Each machine's top lead is an "All projects" chat at
// the top; leads' own threads aren't listed (S77). S82: rows coming and
// going move rather than jump, the count rolls, and a newly paired machine
// is welcomed.
import { useCallback, useMemo, useState } from "react";
import { Platform, Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { recentThreads, type HostThread } from "@shared/nebula/projectThreads";
import { useApp } from "@/nebula/store";
import { refreshHost } from "@/nebula/client";
import { useMachines, useProjectGroups } from "@/nebula/fleet";
import { ProjectMark, type MarkPlace } from "@/components/ProjectMark";
import { LeadChatLink } from "@/components/LeadChatLink";
import { leadKeys, useLeadsAcross } from "@/nebula/useLeads";
import { threadActions } from "@/nebula/threadActions";
import { threadHref } from "@/nebula/routes";
import { ThreadRow } from "@/components/ThreadRow";
import { OfflineBar } from "@/components/OfflineBar";
import { Sheet } from "@/components/Sheet";
import { TabHeader } from "@/components/TabHeader";
import { TAB_BAR_HEIGHT } from "@/components/TabBar";
import { Empty, Unpaired } from "@/components/Empty";
import { PushOffer } from "@/components/HomeHead";
import { UpdateCard } from "@/components/UpdateCard";
import { UsageLine } from "@/components/UsageLine";
import { listStyles } from "@/components/ProjectList";
import { C } from "@/theme";
import { haptic } from "@/lib/haptics";
import { useNow } from "@/lib/useNow";
import { HomeMoments } from "@/components/Moments";
import { RollingCount, Skeleton } from "@/components/Motion";
import { useLayoutOnChange } from "@/lib/motion";
// S83: what waits on you is the Decisions tab's; Home links to it.
import { useWaitingNow } from "@/nebula/decisions";
import { track } from "@/metrics/track";

type Section = { key: "working" | "recent"; title: string; data: HostThread[] };

/** Threads at work: running, or starting up. */
const working = (r: HostThread) => r.agent.status === "running" || r.agent.status === "fresh";

export default function Home() {
  const hosts = useApp((s) => s.hosts);
  const live = useApp((s) => s.live);
  const booted = useApp((s) => s.booted);
  const machines = useMachines();
  const insets = useSafeAreaInsets();
  const now = useNow(null);
  const [pulling, setPulling] = useState(false);
  const [held, setHeld] = useState<HostThread | null>(null);
  const many = hosts.length > 1;

  const groups = useProjectGroups();
  /** Where each machine's project lives, for its icon (a pick on another machine counts). */
  const placesOf = useMemo(() => {
    const m = new Map<string, { name: string; places: MarkPlace[] }>();
    for (const g of groups) {
      const v = { name: g.name, places: g.locations.map((l) => ({ hostId: l.hostId, path: l.path })) };
      for (const l of g.locations) m.set(`${l.hostId}\n${l.projectId}`, v);
    }
    return m;
  }, [groups]);
  const leads = useLeadsAcross();
  const hide = useMemo(() => leadKeys(leads), [leads]);
  const tops = hosts.flatMap((h) => (leads[h.id] ?? []).filter((l) => l.projectId === null).map((l) => ({ host: h, lead: l })));
  const decisions = useWaitingNow(); // Waiting now only (Decisions round 2)
  const recent = useMemo(() => recentThreads(machines, now).filter((r) => !hide.has(r.key)), [machines, now, hide]);
  const sections: Section[] = useMemo(() => {
    const busy = recent.filter(working);
    const rest = recent.filter((r) => !working(r));
    return [...(busy.length ? [{ key: "working" as const, title: "Working", data: busy }] : []), ...(rest.length ? [{ key: "recent" as const, title: "Recent", data: rest }] : [])];
  }, [recent]);
  const revoked = hosts.filter((h) => live[h.id]?.socket === "revoked");
  const loaded = machines.some((m) => m.world.loaded);
  useLayoutOnChange(sections.map((x) => x.data.map((r) => r.key).join(",")).join("\n"));

  const onRefresh = useCallback(async () => {
    setPulling(true);
    haptic.press();
    await Promise.all(hosts.map((h) => refreshHost(h.id).catch(() => {})));
    setTimeout(() => setPulling(false), 400);
  }, [hosts]);

  if (booted && !hosts.length)
    return (
      <View style={{ flex: 1, paddingTop: insets.top }}>
        <Empty title="Pair a machine" body="Run `observatory pair` on the machine that runs your agents, then open its link here or type its code." action="Pair" onAction={() => router.push("/pair")} />
      </View>
    );
  if (hosts.length && revoked.length === hosts.length)
    return (
      <View style={{ flex: 1, paddingTop: insets.top }}>
        <Unpaired />
      </View>
    );

  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <OfflineBar />
      <SectionList
        initialNumToRender={Platform.OS === "web" ? 1000 : undefined}
        sections={sections}
        keyExtractor={(r) => r.key}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingBottom: TAB_BAR_HEIGHT + 90 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={C.muted} />}
        ListHeaderComponent={
          <View style={styles.top}>
            <TabHeader title="Home" />
            <UpdateCard />
            <UsageLine />
            {revoked.map((h) => (
              <Pressable key={h.id} onPress={() => router.push("/pair")} style={styles.revoked} accessibilityRole="button">
                <Text style={styles.revokedText} numberOfLines={2}>
                  {h.name} removed this phone. <Text style={{ color: C.accent }}>Pair again</Text>
                </Text>
              </Pressable>
            ))}
            <PushOffer />
            <HomeMoments />
            {decisions > 0 ? (
              <Pressable
                onPress={() => {
                  haptic.tap();
                  track("action", "decisions.open", { from: "home", c: decisions });
                  router.navigate("/decisions");
                }}
                style={({ pressed }) => [styles.decisions, pressed && { backgroundColor: C.press }]}
                accessibilityRole="button"
                accessibilityLabel={`${decisions === 1 ? "1 decision" : `${decisions} decisions`} waiting on you. Open Decisions`}
              >
                <RollingCount value={decisions} style={styles.decisionsCount} />
                <Text style={styles.decisionsText}>{decisions === 1 ? "decision waiting" : "decisions waiting"}</Text>
                <Text style={styles.decisionsGo}>→</Text>
              </Pressable>
            ) : null}
            {tops.map(({ host, lead }) => (
              <View key={`${host.id}/${lead.agentId}`} style={styles.topChat}>
                <LeadChatLink hostId={host.id} lead={lead} machine={tops.length > 1 ? host.name : undefined} />
              </View>
            ))}
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHead}>
            <Text style={[styles.sectionTitle, section.key === "working" && { color: C.running }]}>{section.title}</Text>
            {section.key === "working" ? <RollingCount value={section.data.length} style={[styles.sectionTitle, styles.count]} /> : null}
          </View>
        )}
        renderItem={({ item, section, index }) => (
          <View style={[listStyles.card, index === 0 && listStyles.cardTop, index === section.data.length - 1 && listStyles.cardBottom]}>
            {index > 0 && <View style={listStyles.sep} />}
            <ThreadRow
              row={item}
              hostId={item.hostId}
              showProject
              machine={many ? item.hostName : undefined}
              mark={(() => {
                const p = item.project && placesOf.get(`${item.hostId}\n${item.project.id}`);
                return p ? <ProjectMark name={p.name} places={p.places} size={16} /> : undefined;
              })()}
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
              <Text style={styles.calmTitle}>All quiet</Text>
              <Text style={listStyles.none}>No thread has done anything in the last day. Projects has them all.</Text>
            </View>
          ) : (
            <Skeleton rows={4} label="Connecting" />
          )
        }
      />
      <Sheet open={!!held} title={held ? `${held.agent.name} · ${held.hostName}` : undefined} groups={held ? threadActions(held.hostId, held.agent, { here: "list", machine: hosts.find((h) => h.id === held.hostId)?.machine ?? held.hostName }) : []} onClose={() => setHeld(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: 16, paddingBottom: 6, gap: 10 },
  sectionHead: { flexDirection: "row", alignItems: "baseline", paddingHorizontal: 20, paddingTop: 18, paddingBottom: 6, gap: 7 },
  sectionTitle: { color: C.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6 },
  count: { color: C.running, opacity: 0.75, fontVariant: ["tabular-nums"] },
  decisions: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: C.panel, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
  decisionsCount: { color: C.waiting, fontSize: 17, fontWeight: "800", fontVariant: ["tabular-nums"] },
  decisionsText: { color: C.text, fontSize: 16, fontWeight: "600", flex: 1 },
  decisionsGo: { color: C.waiting, fontSize: 18, fontWeight: "700" },
  revoked: { backgroundColor: "#3a2430", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  revokedText: { color: C.waiting, fontSize: 14 },
  calm: { paddingTop: 30, alignItems: "center", gap: 4 },
  // The header's padding is the row's own margin.
  topChat: { marginHorizontal: -16 },
  calmTitle: { color: C.text, fontSize: 18, fontWeight: "600" },
});
