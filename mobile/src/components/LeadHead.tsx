// The top of a lead's chat (S77): its face, blinking now and then and
// breathing while it works (S82), its name and what it is. A component of its own, so a blink draws the face and
// not the chat.
import { memo } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { LeadPet } from "@shared/nebula/leadChat";
import { sameProps } from "@/lib/same";
import { C, T } from "@/theme";
import { LeadFace, useBlink, type FaceStatus } from "./LeadFace";
import { Breathe } from "./Motion";

const STATUS: Record<FaceStatus, string> = { idle: "idle", working: "working", calling: "has something for you" };

export const LeadTitle = memo(function LeadTitle({ pet, name, role, label, color, status, working }: { pet: LeadPet; name: string; role: string; label: string; color: string; status: FaceStatus; working: boolean }) {
  const frame = useBlink();
  return (
    <View style={styles.title} accessible accessibilityRole="header" accessibilityLabel={`${label}, ${STATUS[status]}`}>
      <Breathe on={working}>
        <LeadFace pet={pet} size={32} frame={frame} status={status} />
      </Breathe>
      <View style={styles.words}>
        <Text style={[styles.name, { color }]} numberOfLines={1}>
          {name}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {role}
        </Text>
      </View>
    </View>
  );
}, sameProps);

const styles = StyleSheet.create({
  title: { flexDirection: "row", alignItems: "center", gap: 9, maxWidth: 230, flexShrink: 1 },
  words: { flexShrink: 1 },
  name: { fontSize: T.body, fontWeight: "700" },
  meta: { color: C.faint, fontSize: T.caption },
});
