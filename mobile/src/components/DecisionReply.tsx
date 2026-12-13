// A reply's card on the Decisions tab (S83), folded by default to what you
// need to decide (Decisions round 1): its headline on one line, each
// question in two, the options as chips with the reply's own pick starred,
// and one button for the common answer: "Send its picks" (held a moment
// with Undo), "Send 1 A · 2 B" once you've picked, or "Take its picks" when
// they don't answer everything. More shows the card as the reader has it,
// with Decline and a note. A yes/no card is its two buttons. S84: what
// goes shows as Sending… at the tap, and the card goes once it's in.
import { useMemo } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { Decision } from "@/nebula/decisions";
import { pick, sendQuick, setTaps, useSent, useTaps } from "@/nebula/cardPicks";
import { useDraft } from "@/nebula/drafts";
import { replyDeliver, useOutbox } from "@/nebula/outbox";
import { useHost } from "@/nebula/store";
import { liveAsks, picksLine, quickReplies } from "@/nebula/replyCards";
import { recommendedOf } from "@/nebula/decisionView";
import { sendCard, sendSoon, takePicks, undoSoon } from "@/nebula/decisionSend";
import { sendNow, undoLater, useLater } from "@/nebula/laterSend";
import { sent as sentToast } from "@/nebula/toast";
import { Inline, ReplyCard } from "./ReplyCard";
import { DecisionChips } from "./DecisionChips";
import { OutNote, outWords, StuckActs } from "./Outgoing";
import { Markdown } from "./Markdown";
import { Press } from "./Motion";
import { Countdown } from "./Countdown";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { C, R, SLOP, T, TAP } from "@/theme";

/** What a right swipe on this card does now, if anything: the card's
 *  main answer, held with Undo. */
export function swipeSend(d: Decision, picks: Record<number, string>): { label: string; go(): void } | null {
  if (!d.w.card || d.w.prompt) return null;
  if (picksLine(picks)) return { label: `Send ${picksLine(picks)}`, go: () => sendSoon(d, picks, "swipe", false) };
  const rec = recommendedOf(d.w.card);
  return rec.complete ? { label: "Send its picks", go: () => sendSoon(d, rec.picks, "swipe", true) } : null;
}

export function DecisionReply({ d, open, onOpen, onAnswered }: { d: Decision; open: boolean; onOpen(open: boolean): void; onAnswered(): void }) {
  const card = d.w.card!;
  const key = d.key;
  const taps = useTaps(key);
  // The note is the thread's reply box (as the reader's answer bar has it),
  // so Edit after a failure puts it back here (S84).
  const [note, setNote] = useDraft(key);
  const picks = useMemo(() => (taps?.n === d.w.n ? taps.picks : {}), [taps, d.w.n]);
  const line = picksLine(picks);
  const lettered = liveAsks(card).length > 0;
  const quick = useMemo(() => quickReplies(card), [card]);
  const rec = useMemo(() => recommendedOf(card), [card]);
  const later = useLater(d.id);
  // S84: what was sent from here, from the tap: Sending…, then Sent (and
  // the card goes), or Not sent with Retry and Edit.
  const out = useOutbox(d.hostId, d.agent.id).find((i) => i.card === d.w.n);
  const host = useHost(d.hostId);
  // While it goes, the card shows what's going.
  const sent = useSent(key);
  const shown = out && sent?.n === d.w.n ? sent.picks : picks;

  const answerQuick = (text: string) => {
    haptic.press();
    sendQuick(d.hostId, d.agent, d.w.n, text, replyDeliver(d.hostId, d.agent), () => {
      haptic.ok();
      sentToast(`Sent ${text}`);
      onAnswered();
    });
  };
  // A tap while its picks wait to go: you're changing your mind, so they don't.
  const onPick = (n: number, letter: string) => {
    if (later && undoLater(d.id)) setTaps(key, d.w.n, picks);
    pick(key, d.w.n, n, letter);
  };
  const toggle = () => {
    haptic.tap();
    layoutNext();
    onOpen(!open);
  };

  // The one main button: what you picked, else the reply's own picks.
  const hasRec = Object.keys(rec.picks).length > 0;
  const main = line
    ? { label: `Send ${line}${note.trim() ? " + note" : ""}`, go: () => sendCard(d), strong: true }
    : rec.complete
      ? { label: "★ Send its picks", go: () => sendSoon(d, rec.picks, "button", true), strong: true }
      : hasRec
        ? { label: "★ Take its picks", go: () => takePicks(d, picks, rec.picks), strong: false }
        : note.trim()
          ? { label: "Send", go: () => sendCard(d), strong: true }
          : null;

  // The question itself when it's only in the Needs you note ("Shall I
  // merge #12?"): above the buttons.
  const noteText = card.asksNote.trim();
  const status = out ? (
    out.state === "failed" ? (
      <OutNote item={out} />
    ) : (
      <View style={styles.goingRow}>
        <Text style={[styles.going, out.state === "sent" && { color: C.done }]} accessibilityLiveRegion="polite">
          {out.state === "sent" ? `✓ Sent ${out.label ?? ""}` : `Sending ${out.label ?? ""}…${outWords(out, host?.name).replace(/^Sending…/, "")}`}
        </Text>
        <StuckActs item={out} />
      </View>
    )
  ) : later ? (
    <View style={styles.laterRow}>
      <Pressable style={styles.laterMain} onPress={() => sendNow(d.id)} accessibilityRole="button" accessibilityLabel={`Sending ${later.label}. Tap to send it now`}>
        <Text style={styles.going} accessibilityLiveRegion="polite">
          Sending {later.label}…
        </Text>
        <Countdown at={later.at} />
      </Pressable>
      <Press onPress={() => undoSoon(d)} style={styles.undo} accessibilityRole="button" accessibilityLabel={`Undo, don't send ${later.label}`}>
        <Text style={styles.undoText}>Undo</Text>
      </Press>
    </View>
  ) : null;

  if (quick.length && !lettered)
    return (
      <View style={styles.body}>
        {card.headline ? <Inline text={card.headline} style={styles.headline} lines={open ? undefined : 2} /> : null}
        {noteText && !card.asks.length ? <Inline text={noteText.replace(/\s*\n\s*/g, " ")} style={styles.q} lines={3} /> : null}
        {status ?? (
          <View style={styles.quickRow}>
            {quick.map((q, i) => (
              <Press key={q.label} onPress={() => answerQuick(q.text)} style={[styles.quick, i > 0 && styles.quickNo]} accessibilityRole="button" accessibilityLabel={`Answer: ${q.text}`}>
                <Text style={[styles.quickText, i > 0 && { color: C.text }]}>{q.label}</Text>
              </Press>
            ))}
          </View>
        )}
      </View>
    );

  return (
    <View style={styles.body}>
      {card.headline ? <Inline text={card.headline} style={open ? styles.headlineOpen : styles.headline} lines={open ? undefined : 1} /> : null}
      {open ? (
        <>
          <ReplyCard compact card={card} picks={shown} answered={false} live={!out} onPick={onPick} />
          {noteText ? <Markdown text={noteText} /> : null}
        </>
      ) : (
        <DecisionChips card={card} picks={shown} starred={rec.picks} onPick={out ? () => {} : onPick} />
      )}
      {d.w.earlier.length ? (
        <Text style={styles.earlier} numberOfLines={1}>
          Also {d.w.earlier.reduce((k, e) => k + e.asks.length, 0)} left open earlier: open the thread for {d.w.earlier.length === 1 ? "it" : "them"}.
        </Text>
      ) : null}
      {status ?? (
        <>
          {open ? (
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder={lettered ? "Add a note" : `Reply to ${d.agent.name}`}
              placeholderTextColor={C.faint}
              style={styles.note}
              multiline
              accessibilityLabel={lettered ? "A note with your answers" : `Reply to ${d.agent.name}`}
            />
          ) : null}
          <View style={styles.actRow}>
            <Pressable onPress={toggle} hitSlop={SLOP} style={styles.more} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={open ? "Less" : "More: the whole card, Decline and a note"}>
              <Text style={styles.moreText}>{open ? "Less" : "More"}</Text>
            </Pressable>
            {main ? (
              <Press onPress={main.go} style={[styles.main, !main.strong && styles.mainSoft]} accessibilityRole="button" accessibilityLabel={main.label.replace("★ ", "")}>
                <Text style={[styles.mainText, !main.strong && { color: C.accent }]} numberOfLines={1}>
                  {main.label}
                </Text>
              </Press>
            ) : null}
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 14, paddingBottom: 12, gap: 10 },
  headline: { color: C.muted, fontSize: T.small, lineHeight: 19 },
  headlineOpen: { color: C.text, fontSize: T.label, lineHeight: 21, fontWeight: "600" },
  q: { color: C.text, fontSize: T.label, lineHeight: 20 },
  earlier: { color: C.faint, fontSize: T.note },
  quickRow: { flexDirection: "row", gap: 8 },
  quick: { minHeight: TAP, minWidth: 104, alignItems: "center", justifyContent: "center", paddingHorizontal: 18, borderRadius: R.pill, backgroundColor: C.accent },
  quickNo: { backgroundColor: C.raised },
  quickText: { color: C.accentInk, fontSize: T.label, fontWeight: "800" },
  actRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: TAP },
  more: { paddingVertical: 8, paddingRight: 8 },
  moreText: { color: C.muted, fontSize: T.small, fontWeight: "600" },
  main: { marginLeft: "auto", minHeight: TAP, maxWidth: "78%", paddingHorizontal: 16, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center" },
  mainSoft: { backgroundColor: "transparent", borderWidth: 1, borderColor: C.accent },
  mainText: { color: C.accentInk, fontSize: T.label, fontWeight: "800" },
  note: { minHeight: 42, maxHeight: 120, color: C.text, fontSize: T.label, backgroundColor: C.raised, borderRadius: 21, paddingHorizontal: 14, paddingTop: 11, paddingBottom: 10 },
  going: { color: C.muted, fontSize: T.small, fontWeight: "600" },
  goingRow: { gap: 6, minHeight: TAP, justifyContent: "center" },
  laterRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: TAP },
  laterMain: { flex: 1, gap: 6, paddingVertical: 4 },
  undo: { minHeight: TAP, paddingHorizontal: 18, borderRadius: R.pill, backgroundColor: C.raised, alignItems: "center", justifyContent: "center" },
  undoText: { color: C.text, fontSize: T.label, fontWeight: "700" },
});
