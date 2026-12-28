// A card's decisions as chips (Decisions round 1): each question, its
// options as chips (the reply's own pick starred), a tap to pick and a
// second to take it back. The card's "Whole card · note" shows everything as
// the reader has it. Round 2: the question is the card's boldest line, whole
// (its bold lead and the rest, clamped to two lines); chips are TAP tall, a
// letter alone TAP wide. `Options` is shared with the reader's reply card
// (ReplyCard.tsx), with Decline and what was sent. Round
// 3: at large Dynamic Type a question has four lines, not two, and when the
// lead and its why don't fit, the sentence that asks is what shows
// (`askFit`). Calm-down round 1: each question is one compact line pair,
// its number in a small disc. Since then: the question is body size with up
// to four lines, options longer than a word or two take a row each, and
// none is cut short; a hold shows the why of the reply's pick.
import { memo, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { DECLINE, type Ask, type Card } from "@shared/nebula/replycard";
import { optionText as wholeOption } from "@shared/nebula/askOptions";
import { alpha } from "@/lib/colors";
import { asRows, askFit, lineChars, optionText, saysMore } from "@/nebula/decisionView";
import type { Picks } from "@/nebula/replyCards";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { Inline } from "./ReplyCard";
import { Press } from "./Motion";
import { Glyph } from "./icons";
import { C, LH, MONO, R, T, TAP } from "@/theme";

/** Without markup, for a screen reader. */
const plain = (s: string) => s.replace(/\*\*|__|`/g, "");

export const DecisionChips = memo(function DecisionChips({
  card,
  picks,
  starred,
  canTap = true,
  onPick,
}: {
  card: Card;
  picks: Picks;
  /** The reply's own picks. */
  starred: Picks;
  /** False while its answer goes. */
  canTap?: boolean;
  onPick(ask: number, letter: string): void;
}) {
  const asks = card.asks.filter((a) => !a.superseded);
  const { width, fontScale } = useWindowDimensions();
  // Large text: more lines, so the question isn't cut after its lead.
  const lines = fontScale >= 1.35 ? 6 : 4;
  // The card's margins and padding, and the number's column.
  const chars = lineChars(width - 52 - (asks.length > 1 ? 26 : 0), fontScale, lines, T.body);
  return (
    <View style={styles.asks}>
      {asks.map((a) => (
        <View key={a.n} style={styles.ask}>
          <View style={styles.qRow}>
            {asks.length > 1 ? (
              <View style={styles.numDisc}>
                <Text style={styles.num} allowFontScaling={false}>
                  {a.n}
                </Text>
              </View>
            ) : null}
            <Inline text={askFit(a.text, chars)} style={styles.q} lines={lines} />
          </View>
          <Options ask={a} pick={picks[a.n]} star={starred[a.n]} onPick={onPick} canTap={canTap} />
        </View>
      ))}
    </View>
  );
});

/** One decision's options as chips, each whole: the reply's pick starred, the
 *  why of it on a hold, and once answered what was sent ticked, the rest
 *  dimmed. */
export function Options({
  ask,
  pick,
  star,
  canTap,
  answered,
  decline,
  onPick,
}: {
  ask: Ask;
  pick?: string;
  star?: string;
  canTap: boolean;
  answered?: boolean;
  /** Offer Decline after the options (the reader). */
  decline?: boolean;
  onPick?(ask: number, letter: string): void;
}) {
  const [peek, setPeek] = useState<string | null>(null);
  const texts = useMemo(() => ask.options.map((o) => optionText(wholeOption(o))), [ask.options]);
  const rows = asRows(texts);
  if (!ask.options.length) return null;
  const tap = (letter: string) => {
    if (!canTap) return;
    haptic.tap();
    onPick?.(ask.n, letter);
  };
  const hold = (letter: string) => {
    haptic.tap();
    layoutNext();
    setPeek(peek === letter ? null : letter);
  };
  const whole = ask.options.find((o) => o.letter === peek);
  return (
    <View style={styles.optsBox}>
      <View style={[styles.chips, rows && styles.rows]}>
        {ask.options.map((o, i) => {
          const on = pick === o.letter;
          const isStar = star === o.letter && !answered;
          const text = texts[i];
          const more = saysMore(wholeOption(o));
          return (
            <Press
              key={o.letter}
              onPress={() => tap(o.letter)}
              onLongPress={more ? () => hold(o.letter) : undefined}
              delayLongPress={350}
              disabled={!canTap && !more}
              pop={on && !answered}
              style={[styles.chip, rows && styles.chipRow, !text && styles.chipLetter, isStar && !on && styles.chipStar, on && (answered ? styles.chipSent : styles.chipOn), !on && answered && styles.chipDim]}
              accessibilityRole="button"
              accessibilityState={{ selected: on, disabled: !canTap }}
              accessibilityLabel={`${ask.n} ${o.letter}: ${plain(wholeOption(o))}${isStar ? ", its pick" : ""}${on && answered ? ", sent" : ""}`}
              accessibilityHint={more ? "Hold to read why" : undefined}
            >
              {on && answered ? <Glyph id="check" color={C.done} size={13} /> : null}
              <Text style={[styles.letter, on && !answered && styles.onInk]}>
                {o.letter}
              </Text>
              {text ? (
                <Text style={[styles.chipText, rows && styles.rowText, on && !answered && styles.onInk]}>
                  {text}
                </Text>
              ) : null}
              {isStar ? <Text style={[styles.star, on && styles.onInk]}>★</Text> : null}
            </Press>
          );
        })}
        {decline && canTap ? (
          <Press
            onPress={() => tap(DECLINE)}
            pop={pick === DECLINE}
            style={[styles.decline, pick === DECLINE && styles.declineOn]}
            accessibilityRole="button"
            accessibilityState={{ selected: pick === DECLINE }}
            accessibilityLabel={`${ask.n}: decline`}
          >
            <Text style={[styles.declineText, pick === DECLINE && { color: C.text }]}>Decline</Text>
          </Press>
        ) : null}
        {answered && pick === DECLINE ? <Text style={styles.declineText}>Declined</Text> : null}
      </View>
      {whole ? (
        <Pressable onPress={() => hold(whole.letter)} style={styles.whole} accessibilityRole="button" accessibilityLabel={`${whole.letter}: ${plain(wholeOption(whole))}. Tap to close`}>
          <Text style={styles.wholeText}>
            <Text style={styles.letter}>{whole.letter} </Text>
            <Inline text={wholeOption(whole)} />
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  asks: { gap: 20 },
  ask: { gap: 10 },
  qRow: { flexDirection: "row", gap: 8 },
  numDisc: { width: 18, height: 18, borderRadius: 9, backgroundColor: C.raised, alignItems: "center", justifyContent: "center", marginTop: 2 },
  num: { color: C.muted, fontSize: T.tiny, lineHeight: 14, fontWeight: "700", fontVariant: ["tabular-nums"] },
  // The question: what you read first, whole where it can be.
  q: { flex: 1, color: C.text, fontSize: T.body, lineHeight: LH.body, fontWeight: "600" },
  optsBox: { gap: 7 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: TAP,
    maxWidth: "100%",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: R.row,
    backgroundColor: C.raised,
    borderWidth: 1,
    borderColor: C.raised,
  },
  // Options long enough to read: a row each, the card's width.
  rows: { flexDirection: "column", flexWrap: "nowrap", gap: 8 },
  chipRow: { alignSelf: "stretch", minHeight: TAP + 4, gap: 10, paddingVertical: 10 },
  rowText: { flex: 1, fontSize: T.label, lineHeight: LH.label },
  /** A letter alone is still a finger wide. */
  chipLetter: { minWidth: TAP, justifyContent: "center" },
  chipStar: { borderColor: C.accent },
  // Chosen is filled accent, everywhere (the filters over the list too).
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipSent: { backgroundColor: alpha(C.done, 0.18), borderColor: alpha(C.done, 0.6) },
  chipDim: { opacity: 0.45 },
  letter: { color: C.accent, fontSize: T.small, fontWeight: "700", fontFamily: MONO },
  chipText: { color: C.text, fontSize: T.small, lineHeight: LH.small, flexShrink: 1 },
  star: { color: C.accent, fontSize: T.note },
  onInk: { color: C.accentInk },
  decline: { minHeight: TAP, justifyContent: "center", paddingHorizontal: 10, borderRadius: R.row },
  declineOn: { backgroundColor: C.raised },
  declineText: { color: C.faint, fontSize: T.small },
  whole: { backgroundColor: C.raised, borderRadius: R.row, paddingHorizontal: 12, paddingVertical: 9 },
  wholeText: { color: C.text, fontSize: T.small, lineHeight: LH.small },
});
