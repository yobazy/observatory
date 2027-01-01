// At the top of a thread that's part of a bigger piece of work (S161): its
// other threads a tap away, the builder first. Where that work stands is
// the Progress strip's to say, under it. Nothing for a thread on its own.
import { AgentModel, useAgentModel } from "./AgentModel";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { Agent } from "@shared/nebula/types";
import { useThreadWord } from "@/nebula/threadState";
import type { useThreadWork } from "@/nebula/items";
import { threadHref } from "@/nebula/routes";
import { haptic } from "@/lib/haptics";
import { useApp } from "@/nebula/store";
import { asShown } from "@shared/nebula/toParent";
import { ThreadMark } from "./ThreadMark";
import { C, R, T, TAP } from "@/theme";

export function WorkBar({ hostId, work, agent }: { hostId: string; work: ReturnType<typeof useThreadWork>; agent: Agent }) {
  const { builder, reviewers } = work;
  const all = [...(builder ? [{ t: builder, label: "Builder" }] : []), ...reviewers.map((t, i) => ({ t, label: reviewers.length > 1 ? `Review ${i + 1}` : "Review" }))];
  const given = useApp((s) => s.given[hostId]);
  if (all.length < 2) return null;
  return (
    <View style={styles.bar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
          {all.map(({ t, label }) => (
            <Tab key={t.id} hostId={hostId} t={asShown(t, given)} label={label} here={t.id === agent.id} />
          ))}
        </ScrollView>
    </View>
  );
}

function Tab({ hostId, t, label, here }: { hostId: string; t: Agent; label: string; here: boolean }) {
  const model = useAgentModel(hostId, t);
  const word = useThreadWord(hostId, t);
  return (
    <Pressable
      disabled={here}
      onPress={() => {
        haptic.tap();
        router.replace(threadHref(hostId, t.id));
      }}
      accessibilityRole="tab"
      accessibilityState={{ selected: here }}
      accessibilityLabel={`${label}: ${t.name}, ${model}, ${word}${t.unseen ? ", not read" : ""}`}
      style={({ pressed }) => [styles.tab, here && styles.here, pressed && { opacity: 0.7 }]}
    >
      <ThreadMark hostId={hostId} agent={t} size={13} />
      <View>
        <Text style={[styles.label, here && { color: C.text }, t.unseen && styles.unread]}>{label}</Text>
        <AgentModel words={model} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: 16, paddingVertical: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  tabs: { gap: 6 },
  tab: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: TAP, paddingHorizontal: 12, borderRadius: R.pill },
  here: { backgroundColor: C.raised },
  label: { color: C.muted, fontSize: T.note, fontWeight: "600" },
  unread: { color: C.text, fontWeight: "700" },
});
