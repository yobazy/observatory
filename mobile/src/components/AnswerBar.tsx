// The reply box under a card that asks you to decide (S80): the options you
// tapped wait in a "Send 1 A · 2 B" bar that sends them as one reply, the way
// the desktop's answerText writes it, with anything typed or dictated in the
// box after them. "1 a, 2 b" said into the mic taps those options. With no
// taps it's the ordinary reply box. S82: Send gives under the finger, and
// what went shows as a green "✓ Sent 1 A · 2 B" for a moment. S84: what
// goes is taken at the tap and shows in the thread at once. Decisions round
// 2: the card's "Send ★ its picks" held with Undo gives way to this bar's
// Send (sent now, not again) and to ✕ (not sent).
import { useSyncExternalStore } from "react";
import { ScrollView, Pressable, StyleSheet, Text, View } from "react-native";
import { typedAnswers, type Card } from "@shared/nebula/replycard";
import { heldChanges, leaveOut, onHeld } from "@shared/nebula/blockHeld";
import type { Agent } from "@shared/nebula/types";
import { sendAnswer } from "@/nebula/answer";
import { alongWith, blocksId, NOTHING } from "@/nebula/replyBlocks";
import { draftKey, useDraft } from "@/nebula/drafts";
import { clearTaps, setTaps, answerFor, useTaps } from "@/nebula/cardPicks";
import { onOutbox, sendFromBox, type Deliver } from "@/nebula/outbox";
import { unsentOf, useAttachments } from "@/nebula/attachments";
import { Attached } from "./Attach";
import { picksLine, type Skip } from "@/nebula/replyCards";
import { undoLater } from "@/nebula/laterSend";
import { useWriting } from "@/lib/putDown";
import { withHeard } from "@/lib/dictation";
import { haptic } from "@/lib/haptics";
import { ReplyField, RoundButton } from "./ReplyField";
import { Glyph } from "./icons";
import { Press } from "./Motion";
import { useKeyboardUp } from "@/lib/keyboard";
import { C, R, T, TAP } from "@/theme";

export function AnswerBar({
  hostId,
  agent,
  at,
  bottom,
  deliver,
  placeholder,
  sendWord = "Send",
  skip,
  onWriting,
}: {
  hostId: string;
  agent: Agent;
  /** The card the taps answer. */
  at: { n: number; card: Card };
  bottom: number;
  /** How a reply reaches the thread: typed into it, or held for a lead's turn (outbox.ts). */
  deliver: Deliver;
  placeholder?: string;
  /** "Queue" for a lead mid-turn. */
  sendWord?: string;
  /** Messages that aren't you speaking (a lead's event lines). */
  skip?: Skip;
  /** Its note has the keyboard or the mic: not to be swapped away. */
  onWriting?(on: boolean): void;
}) {
  const { onFocused, onMic } = useWriting(onWriting);
  const key = draftKey(hostId, agent.id);
  /** The card's answer held with Undo (decisionSend's id for it). */
  const heldId = `${key}:${at.n}`;
  const [note, setNote] = useDraft(key);
  const taps = useTaps(key);
  const picks = taps?.n === at.n ? taps.picks : {};
  // What you've put in its forms and lists goes too, and is named beside the picks.
  const id = blocksId(hostId, agent, at.n);
  useSyncExternalStore(onHeld, heldChanges);
  // Not while a message has it already (one that didn't go has Retry and Edit).
  const has = useSyncExternalStore(onOutbox, () => answerFor(hostId, agent.id, at.n) !== null);
  const along = has ? NOTHING : alongWith(id, at.card, note);
  const line = [picksLine(picks), ...along.names].filter(Boolean).join(" · ");
  // Photos and videos go with the answer, or are one.
  useAttachments();
  const canSend = !agent.archived && (!!line || !!note.trim() || unsentOf(key).length > 0);
  // On the keyboard the home indicator's room isn't there.
  const keyboard = useKeyboardUp(true);

  // S84: taken at the tap. The picks and the note leave the bar in the same
  // moment and the message shows in the thread at once; whatever is typed
  // next is the next message.
  const send = () => {
    if (agent.archived) return;
    if (sendAnswer(hostId, agent, at, deliver, { skip, went: sendWord === "Send" ? "Sent" : `${sendWord}d` })) return;
    if (sendFromBox(hostId, agent.id, deliver, { after: at.n })) haptic.press();
  };

  // "1 a, 2 b, and ship it after" dictated: taps, then the rest as the note.
  const heard = (words: string) => {
    const got = typedAnswers(at.card, words);
    if (Object.keys(got.picks).length) {
      haptic.tap();
      setTaps(key, at.n, { ...picks, ...got.picks });
      if (got.rest.trim()) setNote((t) => withHeard(t, got.rest));
    } else setNote((t) => withHeard(t, words));
  };

  return (
    <View style={[styles.bar, { paddingBottom: (keyboard ? 0 : bottom) + 8 }]}>
      {agent.archived ? null : <Attached hostId={hostId} agentId={agent.id} draft={note} flush />}
      {line ? (
        <>
          <ScrollView style={{ maxHeight: 96 }} nestedScrollEnabled>
            <Text style={styles.summary}>{line}{note.trim() ? " · With note" : ""}</Text>
          </ScrollView>
          <View style={styles.sendRow}>
            <Pressable
              onPress={() => {
                haptic.tap();
                undoLater(heldId);
                clearTaps(key);
                // Left in the form, but out of this answer until you change it.
                if (along.text) leaveOut(id, along.text);
              }}
              hitSlop={8}
              style={styles.clear}
              accessibilityRole="button"
              accessibilityLabel="Clear the answers"
            >
              <Glyph id="close" color={C.muted} size={15} />
            </Pressable>
            <Press
              onPress={send}
              disabled={!canSend}
              style={[styles.big, !canSend && { opacity: 0.5 }]}
              accessibilityRole="button"
              accessibilityLabel={`${sendWord} ${line}${note.trim() ? " with your note" : ""}`}
            >
              <Text style={styles.bigText}>{sendWord}</Text>
            </Press>
          </View>
        </>
      ) : null}
      <ReplyField
        hostId={hostId}
        agentId={agent.id}
        off={agent.archived}
        text={note}
        setText={setNote}
        placeholder={line ? "Add a note (optional)" : (placeholder ?? "Reply…")}
        label={line ? `A note with ${line}` : `Reply to ${agent.name}`}
        onHeard={heard}
        onFocused={onFocused}
        onMic={onMic}
      >
        {line ? null : <RoundButton onPress={send} disabled={!canSend} label={sendWord} />}
      </ReplyField>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { gap: 8, paddingHorizontal: 12, paddingTop: 8, backgroundColor: C.night, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  sendRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  clear: { width: TAP, height: TAP, alignItems: "center", justifyContent: "center", borderRadius: R.pill, backgroundColor: C.raised },
  big: { flex: 1, minHeight: TAP, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  bigText: { color: C.accentInk, fontSize: T.body, fontWeight: "800" },
  summary: { color: C.text, fontWeight: "600", fontSize: T.label },
});
