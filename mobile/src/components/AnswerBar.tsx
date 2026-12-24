// The reply box under a card that asks you to decide (S80): the options you
// tapped wait in a "Send 1 A · 2 B" bar that sends them as one reply, the way
// the desktop's answerText writes it, with anything typed or dictated in the
// box after them. "1 a, 2 b" said into the mic taps those options. With no
// taps it's the ordinary reply box. S82: Send gives under the finger, and
// what went shows as a green "✓ Sent 1 A · 2 B" for a moment. S84: what
// goes is taken at the tap and shows in the thread at once. Decisions round
// 2: the card's "Send ★ its picks" held with Undo gives way to this bar's
// Send (sent now, not again) and to ✕ (not sent).
import { ScrollView, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { typedAnswers, type Card } from "@shared/nebula/replycard";
import type { Agent } from "@shared/nebula/types";
import { draftKey, draftOf, useDraft } from "@/nebula/drafts";
import { clearTaps, sendPicks, setTaps, tapsOf, useTaps } from "@/nebula/cardPicks";
import { carrying, sendFromBox, type Deliver } from "@/nebula/outbox";
import { unsentOf, useAttachments } from "@/nebula/attachments";
import { AttachButton, Attached } from "./Attach";
import { picksLine, type Skip } from "@/nebula/replyCards";
import { dropLater, undoLater } from "@/nebula/laterSend";
import { sent } from "@/nebula/toast";
import { withHeard } from "@/lib/dictation";
import { haptic } from "@/lib/haptics";
import { Mic, useDictation } from "./Mic";
import { Press } from "./Motion";
import { useKeyboardUp } from "@/lib/keyboard";
import { C, R, TAP } from "@/theme";

export function AnswerBar({
  hostId,
  agent,
  at,
  bottom,
  deliver,
  placeholder,
  sendWord = "Send",
  skip,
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
}) {
  const key = draftKey(hostId, agent.id);
  /** The card's answer held with Undo (decisionSend's id for it). */
  const heldId = `${key}:${at.n}`;
  const [note, setNote] = useDraft(key);
  const taps = useTaps(key);
  const picks = taps?.n === at.n ? taps.picks : {};
  const line = picksLine(picks);
  const dictation = useDictation(hostId) && !agent.archived;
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
    const now = tapsOf(key);
    const picked = now?.n === at.n ? now.picks : {};
    const said = picksLine(picked);
    const went = sendWord === "Send" ? "Sent" : `${sendWord}d`;
    if (said) {
      const text = draftOf(key);
      setNote("");
      sendPicks(hostId, agent, at, picked, text, carrying(deliver, key), skip, () => {
        haptic.ok();
        sent(`${went} ${said}`);
      });
      dropLater(heldId);
    } else if (!sendFromBox(hostId, agent.id, deliver, { after: at.n })) return;
    haptic.press();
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
              }}
              hitSlop={8}
              style={styles.clear}
              accessibilityRole="button"
              accessibilityLabel="Clear the picks"
            >
              <Text style={styles.clearText}>✕</Text>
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
      <View style={styles.row}>
        {agent.archived ? null : <AttachButton hostId={hostId} agentId={agent.id} />}
        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder={line ? "Add a note (optional)" : (placeholder ?? "Reply, or tap the options above…")}
          placeholderTextColor={C.faint}
          multiline
          editable={!agent.archived}
          style={styles.input}
          accessibilityLabel={line ? `A note with ${line}` : `Reply to ${agent.name}`}
        />
        {dictation && <Mic hostId={hostId} onText={heard} />}
        {!line && (
          <Press onPress={send} disabled={!canSend} hitSlop={4} scaleTo={0.9} style={[styles.btn, !canSend && { opacity: 0.35 }]} accessibilityRole="button" accessibilityLabel={sendWord}>
            <Text style={styles.arrow}>↑</Text>
          </Press>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { gap: 8, paddingHorizontal: 12, paddingTop: 8, backgroundColor: C.night, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  sendRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  clear: { width: 40, height: TAP, alignItems: "center", justifyContent: "center", borderRadius: R.pill, backgroundColor: C.raised },
  clearText: { color: C.muted, fontSize: 16, fontWeight: "700" },
  big: { flex: 1, minHeight: TAP, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  bigText: { color: C.accentInk, fontSize: 16, fontWeight: "800" },
  summary: { color: C.text, fontWeight: "600", fontSize: 15 },
  row: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: {
    flex: 1,
    color: C.text,
    fontSize: 16,
    lineHeight: 21,
    backgroundColor: C.panel,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    paddingHorizontal: 14,
    paddingTop: 9,
    paddingBottom: 9,
    minHeight: 40,
    maxHeight: 140,
  },
  btn: { width: 40, height: 40, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center" },
  arrow: { color: C.accentInk, fontSize: 21, fontWeight: "800", marginTop: -2 },
});
