// A run of a lead's updates as one line, "12 earlier updates", over the latest
// (leadRows.ts folds them): what was said stays in view, and a tap shows them.
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { EventRow } from "@/nebula/leadRows";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { C, R, T, TAP } from "@/theme";
import { EventLine } from "./ChatParts";

export function EventRun({ hostId, rows }: { hostId: string; rows: EventRow[] }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.run}>
      <Pressable
        onPress={() => {
          haptic.tap();
          layoutNext();
          setOpen(!open);
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.head, pressed && { backgroundColor: C.press }]}
      >
        <Text style={styles.headText}>{open ? "Hide earlier updates" : `${rows.length} earlier updates`}</Text>
      </Pressable>
      {open ? rows.map((r) => <EventLine key={r.key} hostId={hostId} text={r.text} thread={r.thread} />) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  run: { gap: 8 },
  head: { alignSelf: "center", minHeight: TAP, justifyContent: "center", paddingHorizontal: 14, borderRadius: R.pill },
  headText: { color: C.muted, fontSize: T.note, fontWeight: "600" },
});
