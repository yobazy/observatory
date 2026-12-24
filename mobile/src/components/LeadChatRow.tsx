// A lead's chat row on Home (S77), as the desktop pins it (ChatRow in
// ProjectChat.tsx): "Chat with <project>" at the top of the project's
// threads, or "All projects" at the top of the list for the top lead; its
// face, the first line of its latest reply, and a badge when it asks you
// something, has an unread reply, or waits on a prompt in its terminal.
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { petTint, solidTint, inkOn, type LeadEntry } from "@shared/nebula/leadChat";
import { chatPreview } from "@shared/nebula/projectChat";
import type { LeadRow } from "@/nebula/useLeads";
import { LeadFace } from "./LeadFace";
import { mix } from "@/lib/colors";
import { C, R, T } from "@/theme";

export const LeadChatRow = memo(function LeadChatRow({ lead, row, onPress }: { lead: LeadEntry; row: LeadRow | undefined; onPress(): void }) {
  const top = lead.projectId === null;
  const name = top ? lead.name : `Chat with ${lead.name}`;
  const call = row?.call;
  const prompt = !!row?.prompt;
  const why = prompt
    ? "Waiting on a prompt in its terminal"
    : call?.why === "ask"
      ? `${call.count === 1 ? "A question" : `${call.count} questions`} for you`
      : call?.why === "unread"
        ? "An unread reply"
        : null;
  const tint = petTint(lead.pet);
  const solid = solidTint(tint);
  const sub = prompt ? why! : chatPreview(row?.reply?.text) || (top ? "Ask about any project" : `Ask ${lead.name}, or give it a task`);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}${why ? `: ${why}` : ""}`}
      style={({ pressed }) => [styles.row, { backgroundColor: mix(tint, C.panel, pressed ? 0.2 : 0.1), borderColor: mix(tint, C.panel, 0.3) }]}
    >
      <LeadFace pet={lead.pet} size={36} />
      <View style={styles.text}>
        <Text style={[styles.name, { color: mix(tint, C.text, 0.55) }]} numberOfLines={1}>
          {name}
        </Text>
        <Text style={[styles.sub, prompt && { color: C.waiting }]} numberOfLines={1}>
          {sub}
        </Text>
      </View>
      {prompt ? (
        <Text style={[styles.badge, { backgroundColor: C.waiting, color: C.accentInk }]}>!</Text>
      ) : call?.calling ? (
        <Text style={[styles.badge, { backgroundColor: solid, color: inkOn(solid) }]}>{call.count}</Text>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 11, marginHorizontal: 16, paddingHorizontal: 12, paddingVertical: 10, borderRadius: R.card, borderWidth: 1 },
  text: { flex: 1, gap: 2 },
  name: { fontSize: T.body, fontWeight: "600" },
  sub: { color: C.muted, fontSize: T.small },
  badge: { minWidth: 20, textAlign: "center", fontSize: T.caption, fontWeight: "700", borderRadius: 10, overflow: "hidden", paddingHorizontal: 6, paddingVertical: 1 },
});
