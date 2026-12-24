// At the top of a thread that's part of a bigger piece of work (S161): where
// that work stands, and its other threads a tap away, the builder first.
// Nothing for a thread on its own with no stage to tell.
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { Agent } from "@shared/nebula/types";
import { STAGE_LABEL } from "@shared/nebula/workStage";
import { statusWord } from "@/nebula/home";
import { useThreadWork } from "@/nebula/items";
import { threadHref } from "@/nebula/routes";
import type { World } from "@/nebula/reducer";
import { haptic } from "@/lib/haptics";
import { StatusDot } from "./StatusDot";
import { C, R, T, TAP } from "@/theme";

export function WorkBar({ hostId, world, agent }: { hostId: string; world: World; agent: Agent }) {
  const { stage, builder, reviewers } = useThreadWork(hostId, world, agent.id);
  const all = [...(builder ? [{ t: builder, label: "Builder" }] : []), ...reviewers.map((t, i) => ({ t, label: reviewers.length > 1 ? `Review ${i + 1}` : "Review" }))];
  if (!stage && all.length < 2) return null;
  return (
    <View style={styles.bar}>
      {stage ? (
        <Text style={styles.words} numberOfLines={1}>
          <Text style={styles.stage}>{STAGE_LABEL[stage.stage]}</Text>
          {stage.words ? `  ${stage.words}` : ""}
        </Text>
      ) : null}
      {all.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
          {all.map(({ t, label }) => {
            const here = t.id === agent.id;
            return (
              <Pressable
                key={t.id}
                disabled={here}
                onPress={() => {
                  haptic.tap();
                  router.replace(threadHref(hostId, t.id));
                }}
                accessibilityRole="tab"
                accessibilityState={{ selected: here }}
                accessibilityLabel={`${label}: ${t.name}, ${statusWord(t.status)}${t.unseen ? ", not read" : ""}`}
                style={({ pressed }) => [styles.tab, here && styles.here, pressed && { opacity: 0.7 }]}
              >
                <StatusDot status={t.status} size={7} />
                <Text style={[styles.label, here && { color: C.text }, t.unseen && styles.unread]}>{label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: 16, paddingVertical: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  words: { color: C.muted, fontSize: T.note, paddingVertical: 4 },
  stage: { color: C.text, fontWeight: "600" },
  tabs: { gap: 6 },
  tab: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: TAP, paddingHorizontal: 12, borderRadius: R.pill },
  here: { backgroundColor: C.raised },
  label: { color: C.muted, fontSize: T.note, fontWeight: "600" },
  unread: { color: C.text, fontWeight: "700" },
});
