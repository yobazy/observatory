// Your message from the tap until the thread's own copy of it shows (S84):
// the bubble at once, and under it where it is. Sending… (with why it's
// waiting, when it is: its machine out of reach, the thread waking), Sent,
// Goes when its turn ends, or Not sent with Retry and Edit. The reader and a
// lead's chat draw it in their own bubble; Home's rows say it in a word.
import { Pressable, StyleSheet, Text, View } from "react-native";
import { editBack, retry, type OutItem } from "@/nebula/outbox";
import { useHost } from "@/nebula/store";
import { haptic } from "@/lib/haptics";
import { Appear } from "./Motion";
import { EntryView } from "./Entry";
import { C } from "@/theme";

/** Where it is, in a few words. */
export function outWords(it: OutItem, machine?: string): string {
  if (it.state === "held") return "Goes when its turn ends";
  if (it.state === "sent") return "Sent";
  if (it.state === "failed") return "Not sent";
  if (it.step === "offline") return `Sending… · waiting for ${machine ?? "its machine"}`;
  if (it.step === "wake") return "Sending… · starting it";
  return "Sending…";
}

/** The line under the bubble: its state, and Retry · Edit when it failed. */
export function OutNote({ item }: { item: OutItem }) {
  const host = useHost(item.hostId);
  const words = outWords(item, host?.name);
  if (item.state !== "failed")
    return (
      <Text style={[styles.note, item.state === "sent" && styles.sent]} accessibilityLiveRegion="polite">
        {item.state === "sent" ? "✓ " : ""}
        {words}
      </Text>
    );
  return (
    <View style={styles.failed} accessibilityLiveRegion="assertive">
      <Text style={styles.error} numberOfLines={3}>
        {words}
        {item.error ? <Text style={styles.why}> · {item.error}</Text> : null}
      </Text>
      <View style={styles.acts}>
        <Pressable
          hitSlop={8}
          onPress={() => {
            haptic.press();
            retry(item.id);
          }}
          accessibilityRole="button"
          accessibilityLabel="Retry sending it"
        >
          <Text style={styles.act}>Retry</Text>
        </Pressable>
        <Text style={styles.dot}>·</Text>
        <Pressable
          hitSlop={8}
          onPress={() => {
            haptic.tap();
            editBack(item.id);
          }}
          accessibilityRole="button"
          accessibilityLabel="Edit it: put it back in the reply box"
        >
          <Text style={styles.act}>Edit</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** The reader's bubble for a message on its way: yours, dimmed until it's sent. */
export function OutBubble({ item }: { item: OutItem }) {
  return (
    <Appear style={styles.wrap}>
      <View style={[styles.full, item.state !== "sent" && styles.dim]}>
        <EntryView e={{ n: -1, kind: "you", text: item.text, at: 0, steps: [] }} last={false} />
      </View>
      <OutNote item={item} />
    </Appear>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "flex-end", gap: 4 },
  full: { alignSelf: "stretch" },
  dim: { opacity: 0.7 },
  note: { color: C.faint, fontSize: 12, textAlign: "right" },
  sent: { color: C.done },
  failed: { alignItems: "flex-end", gap: 2, maxWidth: "88%" },
  error: { color: C.error, fontSize: 12, fontWeight: "600", textAlign: "right" },
  why: { color: C.muted, fontWeight: "400" },
  acts: { flexDirection: "row", gap: 6 },
  act: { color: C.accent, fontSize: 13, fontWeight: "700" },
  dot: { color: C.faint, fontSize: 13 },
});
