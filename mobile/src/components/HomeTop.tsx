// What Home's head held (S60, S75, S83), at the top of Projects since S97
// made the first tab the assistant's Chat: an update ready, the usage line,
// a machine that removed this phone, the offer of notifications, the day's
// moments, "N decisions waiting" (opening Decisions) and each machine's
// top lead as an "All projects" chat.
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { useApp, useSockets } from "@/nebula/store";
import { useWaitingNow } from "@/nebula/decisions";
import { useLeadsAcross } from "@/nebula/useLeads";
import { LeadChatLink } from "./LeadChatLink";
import { PushOffer } from "./HomeHead";
import { UpdateCard } from "./UpdateCard";
import { UsageLine } from "./UsageLine";
import { HomeMoments } from "./Moments";
import { RollingCount } from "./Motion";
import { haptic } from "@/lib/haptics";
import { track } from "@/metrics/track";
import { C, T, TAP } from "@/theme";
import { mix } from "@/lib/colors";
import { Glyph } from "@/components/icons";
import { EDGE } from "@/lib/edge";

export const HomeTop = memo(function HomeTop() {
  const hosts = useApp((s) => s.hosts);
  const sockets = useSockets();
  const leads = useLeadsAcross();
  const tops = hosts.flatMap((h) => (leads[h.id] ?? []).filter((l) => l.projectId === null).map((l) => ({ host: h, lead: l })));
  const decisions = useWaitingNow(); // Waiting now only (Decisions round 2)
  // All of them, and the page under this says it itself.
  const gone = hosts.filter((h) => sockets[h.id] === "revoked");
  const revoked = gone.length < hosts.length ? gone : [];
  return (
    <View style={styles.wrap}>
      <UpdateCard />
      <UsageLine />
      {revoked.map((h) => (
        <Pressable key={h.id} onPress={() => router.push("/pair")} style={({ pressed }) => [styles.revoked, pressed && { opacity: 0.7 }]} accessibilityRole="button">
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
          <Glyph id="right" color={C.waiting} size={13} />
        </Pressable>
      ) : null}
      {tops.map(({ host, lead }) => (
        <View key={`${host.id}/${lead.agentId}`} style={styles.topChat}>
          <LeadChatLink hostId={host.id} lead={lead} machine={tops.length > 1 ? host.name : undefined} />
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  decisions: { ...EDGE, flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: C.panel, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
  decisionsCount: { color: C.waiting, fontSize: T.title, fontWeight: "800", fontVariant: ["tabular-nums"] },
  decisionsText: { color: C.text, fontSize: T.body, fontWeight: "600", flex: 1 },
  revoked: { backgroundColor: mix(C.error, C.panel, 0.2), borderRadius: 10, minHeight: TAP, justifyContent: "center", paddingHorizontal: 12, paddingVertical: 9 },
  revokedText: { color: C.waiting, fontSize: T.small },
  // The header's padding is the row's own margin.
  topChat: { marginHorizontal: -16 },
});
