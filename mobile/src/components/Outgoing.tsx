// Your message from the tap until the thread's own copy of it shows (S84):
// the bubble at once, and under it where it is. Sending… (with the step it's
// on: its machine out of reach, its card checked, the thread waking, its
// keys going in), Sent, Goes when its turn ends, or Not sent with Retry and
// Edit. Stuck a while before any key went, it offers Cancel (back to the
// box, unsent) and Retry. The reader and a lead's chat draw it in their own
// bubble; Home's rows say it in a word. S111: the reader's starts as the box.
import { useContext, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { cancel, canCancel, editBack, retry, STUCK_MS, type OutItem } from "@/nebula/outbox";
import { outWords } from "@/nebula/outWords";
import { useHost } from "@/nebula/store";
import { haptic } from "@/lib/haptics";
import { Appear } from "./Motion";
import { SentBubble } from "./SendMorph";
import { takeFrom } from "@/lib/morph";
import { C, T, SLOP } from "@/theme";
import { wordsOf } from "@/lib/media";
import { MediaHost } from "./mediaHost";
import { Fade } from "./Arrival";
import { MORPH_MS } from "@shared/nebula/motion";

export { outWords };

/** Whether it's been going since its try began for STUCK_MS, re-rendering when it has. */
function useStuck(item: OutItem): boolean {
  const left = item.since + STUCK_MS - Date.now();
  const [, tick] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => tick((n) => n + 1), left);
    return () => clearTimeout(t);
  }, [left]);
  return left <= 0;
}

function Act({ label, hint, onPress }: { label: string; hint: string; onPress(): void }) {
  return (
    <Pressable hitSlop={SLOP} onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.5 }} accessibilityRole="button" accessibilityLabel={hint}>
      <Text style={styles.act}>{label}</Text>
    </Pressable>
  );
}

/** Cancel · Retry for a message stuck sending before any key went. */
export function StuckActs({ item }: { item: OutItem }) {
  const stuck = useStuck(item);
  if (item.state !== "sending" || !stuck || !canCancel(item)) return null;
  return (
    <View style={styles.acts}>
      <Act
        label="Cancel"
        hint="Cancel: take it back unsent"
        onPress={() => {
          haptic.tap();
          cancel(item.id);
        }}
      />
      {/* One its machine holds needs no second try from here. */}
      {item.parcel ? null : (
        <>
          <Text style={styles.dot}>·</Text>
          <Act
            label="Retry"
            hint="Retry sending it"
            onPress={() => {
              haptic.press();
              retry(item.id);
            }}
          />
        </>
      )}
    </View>
  );
}

/** The line under the bubble: its state, and Retry · Edit when it failed. */
export function OutNote({ item }: { item: OutItem }) {
  const host = useHost(item.hostId);
  const words = outWords(item, host?.name);
  if (item.state !== "failed")
    return (
      <View style={styles.going}>
        <Text style={[styles.note, item.state === "sent" && styles.sent]} accessibilityLiveRegion="polite">
          {words}
        </Text>
        <StuckActs item={item} />
      </View>
    );
  return (
    <View style={styles.failed} accessibilityLiveRegion="assertive">
      <Text style={styles.error} numberOfLines={3}>
        {words}
        {item.error ? <Text style={styles.why}> · {item.error}</Text> : null}
      </Text>
      <View style={styles.acts}>
        <Act
          label="Retry"
          hint="Retry sending it"
          onPress={() => {
            haptic.press();
            retry(item.id);
          }}
        />
        <Text style={styles.dot}>·</Text>
        <Act
          label="Edit"
          hint="Edit it: put it back in the reply box"
          onPress={() => {
            haptic.tap();
            editBack(item.id);
          }}
        />
      </View>
    </View>
  );
}

/** The reader's bubble for a message on its way: yours, in the project's
 *  `tint` (S105), dimmed until it's sent. S111: sent from the box just now,
 *  it starts as the box and becomes its bubble; else it rises in. */
export function OutBubble({ item, tint }: { item: OutItem; tint?: string }) {
  const [from] = useState(() => takeFrom(item.id));
  // Its pictures and videos show under it (Attach.tsx), the ones still going up with their progress.
  const media = useContext(MediaHost);
  const words = media ? wordsOf(item.text) : item.text;
  const body = (
    <>
      <View style={[styles.full, item.state !== "sent" && styles.dim]}>
        {words ? <SentBubble text={words} tint={tint} from={from} /> : null}
        {media ? (
          <View style={styles.media}>
            <media.Media text={item.text} attach={item.attach} />
          </View>
        ) : null}
      </View>
      {/* Once the bubble's over it: it would sit on top of it on its way. */}
      <Fade on={!!from} delay={MORPH_MS}>
        <OutNote item={item} />
      </Fade>
    </>
  );
  return from ? <View style={styles.wrap}>{body}</View> : <Appear style={styles.wrap}>{body}</Appear>;
}

const styles = StyleSheet.create({
  wrap: { alignItems: "flex-end", gap: 4 },
  full: { alignSelf: "stretch", gap: 4 },
  media: { alignSelf: "flex-end" },
  dim: { opacity: 0.7 },
  note: { color: C.faint, fontSize: T.caption, textAlign: "right" },
  sent: { color: C.done },
  going: { alignItems: "flex-end", gap: 2 },
  failed: { alignItems: "flex-end", gap: 2, maxWidth: "88%" },
  error: { color: C.error, fontSize: T.caption, fontWeight: "600", textAlign: "right" },
  why: { color: C.muted, fontWeight: "400" },
  acts: { flexDirection: "row", gap: 6 },
  act: { color: C.accent, fontSize: T.note, fontWeight: "700" },
  dot: { color: C.faint, fontSize: T.note },
});
