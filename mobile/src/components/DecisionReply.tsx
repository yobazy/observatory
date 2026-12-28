// A reply's card on the Decisions tab (S83), folded by default to what you
// need to decide (Decisions round 1): its headline on one line, each
// question in two, the options as chips with the reply's own pick starred,
// and one button for the common answer. "Whole card · note" shows the card
// as the reader has it, with Decline and a note. A yes/no card is its two
// buttons. S84: what goes shows as Sending… at the tap, and the card goes
// once it's in. Round 2: the button says what it sends ("Send ★ 1 A · 2 C",
// held a moment with Undo; "Send 1 A · 2 B"; "Use its 2 ★ picks"); a tap that
// answers a one-decision card holds it the same way (tap it again to take
// it back); the note is the card's own, never the thread's reply box.
// Round 3: Undo of a chip's answer puts back what was picked before the
// tap (`chipPick`); an answer held when the app was closed comes back as
// its picks, with a line saying it wasn't sent. Calm-down round 1: Reply
// (a bubble) opens the whole card with Decline and a note; asks left open
// earlier are one quiet "+2 earlier" that opens the thread, unless they're all
// it asks: then they're the card's questions, answered as any are.
import { useMemo, useSyncExternalStore } from "react";
import { router } from "expo-router";
import { threadHref } from "@/nebula/routes";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { withoutFences } from "@shared/nebula/replyBlocks";
import type { Decision } from "@/nebula/decisions";
import { sendQuick, useSent, useTaps } from "@/nebula/cardPicks";
import { useDraft } from "@/nebula/drafts";
import { replyDeliver, useOutbox } from "@/nebula/outbox";
import { useHost } from "@/nebula/store";
import { liveAsks, quickReplies } from "@/nebula/replyCards";
import { mainOf, recommendedOf } from "@/nebula/decisionView";
import { askedCard, chipPick, noteKey, pickedOn, sendCard, sendSoon, takePicks, undoSoon } from "@/nebula/decisionSend";
import { sendNow, useLater, useUnsent } from "@/nebula/laterSend";
import { sent as sentToast } from "@/nebula/toast";
import { Inline, ReplyCard } from "./ReplyCard";
import { DecisionChips } from "./DecisionChips";
import { going, HeldRow, MainButton } from "./CardSend";
import { OutNote, outWords, StuckActs } from "./Outgoing";
import { alongWith, blocksId, formName, hasForm, noteBeside } from "@/nebula/replyBlocks";
import { heldChanges, onHeld } from "@shared/nebula/blockHeld";
import { BlockHomeContext, type BlockHome } from "./blocks/context";
import { ReplyMd } from "./blocks/ReplyMd";
import { Press } from "./Motion";
import { Glyph } from "./icons";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { C, LH, R, SLOP, T, TAP } from "@/theme";

export function DecisionReply({ d, open, onOpen, onAnswered }: { d: Decision; open: boolean; onOpen(open: boolean): void; onAnswered(): void }) {
  const { card, carried } = useMemo(() => askedCard(d), [d]);
  const key = d.key;
  const taps = useTaps(key);
  // The card's own note (decisionSend's noteKey), so Edit after a failure
  // puts it back here (S84) and the thread's reply box never goes with it.
  const [note, setNote] = useDraft(noteKey(d));
  const picks = useMemo(() => (taps?.n === d.w.n ? taps.picks : {}), [taps, d.w.n]);
  const live = useMemo(() => liveAsks(card), [card]);
  const lettered = live.length > 0;
  // A lead's question is answered by its letters, not a word sent to its thread.
  const quick = useMemo(() => (d.w.lead ? [] : quickReplies(card)), [card, !d.w.lead]);
  const rec = useMemo(() => recommendedOf(card), [card]);
  const later = useLater(d.id);
  // S84: what was sent from here, from the tap: Sending…, then Sent (and
  // the card goes), or Not sent with Retry and Edit.
  const out = useOutbox(d.hostId, d.agent.id).find((i) => i.card === d.w.n);
  const host = useHost(d.hostId);
  // While it goes, the card shows what's going.
  const sent = useSent(key);
  // What's typed as "2 A" shows as picked.
  const shown = out && sent?.n === d.w.n ? sent.picks : later ? picks : pickedOn(d, picks, note).picks;
  const form = hasForm(card);
  /** One decision, nothing else asked: a tap on a chip answers the card. */
  const single = !form && live.length === 1 && card.asks.filter((a) => !a.superseded).length === 1;

  useSyncExternalStore(onHeld, heldChanges, heldChanges);
  const id = blocksId(d.hostId, d.agent, d.w.n);
  /** What you ticked in the thread goes with a one-tap answer, so it's named. */
  const ticked = alongWith(id, card, "").names;
  const answerQuick = (text: string) => {
    haptic.press();
    sendQuick(d.hostId, d.agent, { n: d.w.n, card: d.w.card! }, text, replyDeliver(d.hostId, d.agent), () => {
      haptic.ok();
      sentToast(`Sent ${[text, ...ticked].join(" · ")}`);
      onAnswered();
    });
  };
  // A tap while its picks wait to go: you're changing your mind, so they
  // don't. On a folded one-decision card, a pick is the answer: held a
  // moment with Undo (the same chip again takes it back).
  const onPick = (n: number, letter: string) => void chipPick(d, n, letter, !open && single);
  const unsent = useUnsent(d.id) && !out && !later;
  const earlier = carried ? 0 : d.w.earlier.reduce((k, e) => k + e.asks.length, 0);
  const toggle = () => {
    haptic.tap();
    layoutNext();
    onOpen(!open);
  };

  // The one main button, saying what it sends.
  // A form goes from the opened card, whole and in view; folded, it says there's one.
  const beside = noteBeside(note, form);
  const said = pickedOn(d, picks, beside);
  const main = form && !open ? null : mainOf(card, said.picks, !!said.rest.trim(), alongWith(id, card, beside, form).names);
  const home: BlockHome = { hostId: d.hostId, agentId: d.agent.id, id, live: !out, latest: !out, waits: out?.state === "failed", asks: card.asks, picks: shown, pick: onPick, said: out?.text ?? null };
  const onMain = () => {
    if (!main) return;
    if (main.kind === "send") sendCard(d, form);
    else if (main.kind === "hold") sendSoon(d, main.picks, "button", true);
    else takePicks(d, picks, main.picks);
  };

  // The question itself when it's only in the Needs you note ("Shall I
  // merge #12?"): above the buttons.
  const noteText = card.asksNote.trim();
  /** What it said last, over questions from before it. */
  const headline = d.w.card!.headline;
  const status = out ? (
    out.state === "failed" ? (
      <OutNote item={out} />
    ) : (
      <View style={styles.goingRow}>
        <Text style={[going.text, out.state === "sent" && { color: C.done }]} accessibilityLiveRegion="polite">
          {out.state === "sent" ? `Sent ${out.label ?? ""}` : `Sending ${out.label ?? ""}…${outWords(out, host?.name).replace(/^Sending…/, "")}`}
        </Text>
        <StuckActs item={out} />
      </View>
    )
  ) : later ? (
    <HeldRow later={later} onNow={() => sendNow(d.id)} onUndo={() => undoSoon(d)} />
  ) : null;

  if (quick.length && !lettered)
    return (
      <View style={styles.body}>
        {card.headline ? <Inline text={card.headline} style={styles.headline} lines={open ? undefined : 2} /> : null}
        {noteText && !card.asks.length ? <Inline text={withoutFences(noteText).replace(/\s*\n\s*/g, " ")} style={styles.q} lines={3} /> : null}
        {!status && ticked.length ? <Text style={styles.with}>With {ticked.join(" · ")}</Text> : null}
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
      {headline ? <Inline text={headline} style={open ? styles.headlineOpen : styles.headline} lines={open ? undefined : 2} /> : null}
      {carried ? <Text style={styles.from}>{card.asks.length === 1 ? "Still open from an earlier reply" : `${card.asks.length} still open from earlier replies`}</Text> : null}
      {open ? (
        <BlockHomeContext.Provider value={home}>
          <ReplyCard compact card={card} picks={shown} answered={false} live={!out} onPick={onPick} />
          {noteText ? <ReplyMd text={noteText} /> : null}
        </BlockHomeContext.Provider>
      ) : (
        <>
          {noteText && !card.asks.length ? <Inline text={withoutFences(noteText).replace(/\s*\n\s*/g, " ")} style={styles.q} lines={4} /> : null}
          <DecisionChips card={card} picks={shown} starred={rec.picks} canTap={!out} onPick={onPick} />
          {form && !status ? (
            <Press onPress={toggle} style={styles.fill} accessibilityRole="button" accessibilityLabel={`Fill in ${formName(card)}`}>
              <Text style={styles.fillText} numberOfLines={2}>
                Fill in {formName(card)}
              </Text>
            </Press>
          ) : null}
        </>
      )}
      {unsent ? <Text style={styles.unsent}>Not sent while the app was away.</Text> : null}
      {status ?? (
        <>
          {open ? (
            <TextInput
              selectionColor={C.accent}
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
            <Pressable
              onPress={toggle}
              hitSlop={SLOP}
              style={({ pressed }) => [styles.more, open && styles.moreOn, pressed && { opacity: 0.7 }]}
              accessibilityRole="button"
              accessibilityState={{ expanded: open }}
              accessibilityLabel={open ? "Fold the card" : "Reply: the whole card, Decline and a note"}
            >
              <Glyph id="bubble" color={C.muted} size={14} bg={open ? C.raised : C.panel} />
              <Text style={styles.moreText}>{open ? "Fold" : "Reply"}</Text>
            </Pressable>
            {earlier ? (
              <Pressable
                onPress={() => (haptic.tap(), router.push(threadHref(d.hostId, d.agent.id)))}
                hitSlop={SLOP}
                style={styles.earlier}
                accessibilityRole="link"
                accessibilityLabel={`${earlier} more left open earlier. Open the thread`}
              >
                <Text style={styles.earlierText}>+{earlier} earlier</Text>
              </Pressable>
            ) : null}
            {main ? <MainButton main={main} onPress={onMain} /> : null}
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 14, paddingBottom: 12, gap: 10 },
  headline: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  headlineOpen: { color: C.text, fontSize: T.label, lineHeight: LH.label, fontWeight: "600" },
  q: { color: C.text, fontSize: T.body, lineHeight: LH.body, fontWeight: "600" },
  from: { color: C.faint, fontSize: T.note, lineHeight: LH.note, fontWeight: "600" },
  earlier: { paddingVertical: 8, paddingHorizontal: 4 },
  earlierText: { color: C.faint, fontSize: T.note, fontWeight: "600" },
  quickRow: { flexDirection: "row", gap: 8 },
  quick: { minHeight: TAP, minWidth: 104, alignItems: "center", justifyContent: "center", paddingHorizontal: 18, borderRadius: R.pill, backgroundColor: C.accent },
  quickNo: { backgroundColor: C.raised },
  quickText: { color: C.accentInk, fontSize: T.label, fontWeight: "700" },
  // Wraps at large text, the button then on a line of its own.
  actRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, minHeight: TAP },
  more: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 7, paddingHorizontal: 12, borderRadius: R.pill, borderWidth: 1, borderColor: C.line },
  moreOn: { backgroundColor: C.raised, borderColor: C.raised },
  moreText: { color: C.muted, fontSize: T.small, fontWeight: "600" },
  // Several lines: a row's corners, not a pill's.
  note: {
    minHeight: 42,
    maxHeight: 120,
    color: C.text,
    fontSize: T.label,
    lineHeight: LH.label,
    backgroundColor: C.raised,
    borderRadius: R.row,
    paddingHorizontal: 14,
    paddingTop: 11,
    paddingBottom: 10,
  },
  with: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  fill: { minHeight: TAP, paddingHorizontal: 16, paddingVertical: 8, borderRadius: R.row, borderWidth: 1, borderColor: C.accent, alignItems: "center", justifyContent: "center" },
  fillText: { color: C.accent, fontSize: T.label, fontWeight: "700" },
  unsent: { color: C.amber, fontSize: T.small, lineHeight: LH.small },
  goingRow: { gap: 6, minHeight: TAP, justifyContent: "center" },
});
