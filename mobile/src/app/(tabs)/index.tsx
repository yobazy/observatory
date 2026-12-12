// Home (S60, S75): what needs you on every machine first, each with the
// question on its screen, then Recent: the threads working or waiting, or
// active in the last day, newest first. Rows say their machine when there's
// more than one. A machine that removed this phone says so here. Pull down
// for fresh worlds. The first tab (S75); ＋ is the tab bar's. Each machine's
// top lead is an "All projects" chat at the top; leads' own threads aren't
// listed (S77). S82: rows coming and going from Needs you move rather than
// jump, its count rolls, and answering the last one gets an "All clear".
import { useCallback, useMemo, useState } from "react";
import { Platform, Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { needsYouAcross, recentThreads, type HostThread } from "@shared/nebula/projectThreads";
import { useApp } from "@/nebula/store";
import { refreshHost } from "@/nebula/client";
import { useMachines, useProjectGroups } from "@/nebula/fleet";
import { ProjectMark, type MarkPlace } from "@/components/ProjectMark";
import { LeadChatLink } from "@/components/LeadChatLink";
import { leadKeys, useLeadsAcross } from "@/nebula/useLeads";
import { useQuestions } from "@/nebula/useQuestions";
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
// S80: a thread whose reply asks you to decide waits here, answered in place.
import { useWaitingCards } from "@/nebula/useCards";
import { cardWhy } from "@/nebula/replyCards";
import { CardAnswer } from "@/components/ReplyEntry";
import { TOP_PET } from "@shared/nebula/leadChat";
import { HomeMoments } from "@/components/Moments";
import { RollingCount, Skeleton } from "@/components/Motion";
import { useLayoutOnChange } from "@/lib/motion";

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
  const cards = useWaitingCards(machines, hide); // S80
  const asking = useMemo(() => new Set(Object.keys(cards)), [cards]);
  const needs = useMemo(() => needsYouAcross(machines, asking).filter((r) => !hide.has(r.key)), [machines, hide, asking]);
  const recent = useMemo(() => {
    const waiting = new Set(needs.map((r) => r.key));
    return recentThreads(machines, now).filter((r) => !waiting.has(r.key) && !hide.has(r.key));
  }, [machines, needs, now, hide]);
  // Only threads at a prompt have a question on screen (S80: a card's is in its reply).
  const questions = useQuestions(useMemo(() => needs.filter((r) => r.agent.status === "needs_feedback"), [needs]));
  const sections: Section[] = useMemo(
    () => [...(needs.length ? [{ key: "needs" as const, title: "Needs you", data: needs }] : []), ...(recent.length ? [{ key: "recent" as const, title: "Recent", data: recent }] : [])],
    [needs, recent],
  );
  const revoked = hosts.filter((h) => live[h.id]?.socket === "revoked");
  const loaded = machines.some((m) => m.world.loaded);
  // S82: which machines are counted, so one dropping out isn't "all clear".
  const reached = hosts.filter((h) => live[h.id]?.socket === "up" && live[h.id]?.world.loaded).map((h) => h.id).join(",");
  useLayoutOnChange(needs.map((r) => r.key).join("\n"));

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
            <HomeMoments needs={needs.length} reached={reached} pet={tops[0]?.lead.pet ?? TOP_PET} />
            {tops.map(({ host, lead }) => (
              <View key={`${host.id}/${lead.agentId}`} style={styles.topChat}>
                <LeadChatLink hostId={host.id} lead={lead} machine={tops.length > 1 ? host.name : undefined} />
              </View>
            ))}
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHead}>
            <Text style={[styles.sectionTitle, section.key === "needs" && { color: C.waiting }]}>{section.title}</Text>
            {section.key === "needs" ? <RollingCount value={section.data.length} style={[styles.sectionTitle, styles.count]} /> : null}
          </View>
        )}
        renderItem={({ item, section, index }) => (
          <View style={[listStyles.card, index === 0 && listStyles.cardTop, index === section.data.length - 1 && listStyles.cardBottom]}>
            {index > 0 && <View style={listStyles.sep} />}
            <ThreadRow
              row={item}
              hostId={item.hostId}
              why={section.key === "needs" ? (questions[item.key] ?? (cards[item.key] ? cardWhy(cards[item.key].card) : undefined)) : undefined}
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
            {section.key === "needs" && cards[item.key] ? <CardAnswer hostId={item.hostId} agent={item.agent} n={cards[item.key].n} card={cards[item.key].card} /> : null}
          </View>
        )}
        ListEmptyComponent={
          loaded ? (
            <View style={styles.calm}>
              <Text style={styles.calmTitle}>Nothing needs you</Text>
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
  count: { color: C.waiting, opacity: 0.75, fontVariant: ["tabular-nums"] },
  revoked: { backgroundColor: "#3a2430", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  revokedText: { color: C.waiting, fontSize: 14 },
  calm: { paddingTop: 30, alignItems: "center", gap: 4 },
  // The header's padding is the row's own margin.
  topChat: { marginHorizontal: -16 },
  calmTitle: { color: C.text, fontSize: 18, fontWeight: "600" },
});
