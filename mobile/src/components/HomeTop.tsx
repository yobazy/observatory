// What the app has to tell you itself (S60, S75, S83). On Home, under its box
// (HomeNotes): an update ready, a machine that removed this phone, the offer
// of notifications and the day's moments. At the top of Projects: the usage
// line and each machine's top lead as an "All projects" chat.
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { useApp, useSockets } from "@/nebula/store";
import { useLeadsAcross } from "@/nebula/useLeads";
import { LeadChatLink } from "./LeadChatLink";
import { PushOffer } from "./HomeHead";
import { UpdateCard } from "./UpdateCard";
import { UsageLine } from "./UsageLine";
import { HomeMoments } from "./Moments";
import { C, T, TAP } from "@/theme";
import { mix } from "@/lib/colors";

export const HomeNotes = memo(function HomeNotes() {
  const hosts = useApp((s) => s.hosts);
  const sockets = useSockets();
  // All of them, and the page under this says it itself.
  const gone = hosts.filter((h) => sockets[h.id] === "revoked");
  const revoked = gone.length < hosts.length ? gone : [];
  return (
    <>
      <UpdateCard />
      {revoked.map((h) => (
        <Pressable key={h.id} onPress={() => router.push("/pair")} style={({ pressed }) => [styles.revoked, pressed && { opacity: 0.7 }]} accessibilityRole="button">
          <Text style={styles.revokedText} numberOfLines={2}>
            {h.name} removed this phone. <Text style={{ color: C.accent }}>Pair again</Text>
          </Text>
        </Pressable>
      ))}
      <PushOffer />
      <HomeMoments />
    </>
  );
});

export const ProjectsTop = memo(function ProjectsTop() {
  const hosts = useApp((s) => s.hosts);
  const leads = useLeadsAcross();
  const tops = hosts.flatMap((h) => (leads[h.id] ?? []).filter((l) => l.projectId === null).map((l) => ({ host: h, lead: l })));
  return (
    <View style={styles.wrap}>
      <UsageLine />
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
  revoked: { backgroundColor: mix(C.error, C.panel, 0.2), borderRadius: 10, minHeight: TAP, justifyContent: "center", paddingHorizontal: 12, paddingVertical: 9 },
  revokedText: { color: C.waiting, fontSize: T.small },
  // The header's padding is the row's own margin.
  topChat: { marginHorizontal: -16 },
});
