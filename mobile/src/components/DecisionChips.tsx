// A Decisions card's decisions, folded to what you need to decide
// (Decisions round 1): each question in two lines at most, its options as
// short chips (the reply's own pick starred; a bold lead alone stands for
// its question), a tap to pick and a second to
// take it back. Holding a chip shows the whole option under its decision;
// the card's More shows everything as the reader has it.
import { memo, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Ask, Card } from "@shared/nebula/replycard";
import { askLine, chipText } from "@/nebula/decisionView";
import type { Picks } from "@/nebula/replyCards";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { Inline } from "./ReplyCard";
import { Press } from "./Motion";
import { C, MONO, R, T } from "@/theme";

/** Without markup, for a screen reader. */
const plain = (s: string) => s.replace(/\*\*|__|`/g, "");

export const DecisionChips = memo(function DecisionChips({
  card,
  picks,
  starred,
  onPick,
}: {
  card: Card;
  picks: Picks;
  /** The reply's own picks. */
  starred: Picks;
  onPick(ask: number, letter: string): void;
}) {
  const [peek, setPeek] = useState<{ n: number; letter: string } | null>(null);
  const asks = card.asks.filter((a) => !a.superseded);
  return (
    <View style={styles.asks}>
      {asks.map((a) => (
        <AskChips
          key={a.n}
          ask={a}
          pick={picks[a.n]}
          star={starred[a.n]}
          many={asks.length > 1}
          peek={peek?.n === a.n ? peek.letter : null}
          onPeek={(letter) => {
            layoutNext();
            setPeek(letter ? { n: a.n, letter } : null);
          }}
          onPick={onPick}
        />
      ))}
    </View>
  );
});

function AskChips({
  ask,
  pick,
  star,
  many,
  peek,
  onPeek,
  onPick,
}: {
  ask: Ask;
  pick?: string;
  star?: string;
  /** More than one decision: numbered. */
  many: boolean;
  peek: string | null;
  onPeek(letter: string | null): void;
  onPick(ask: number, letter: string): void;
}) {
  const shorts = useMemo(() => ask.options.map((o) => chipText(o.label)), [ask.options]);
  const peeked = peek ? ask.options.find((o) => o.letter === peek) : null;
  return (
    <View style={styles.ask}>
      <View style={styles.qRow}>
        {many ? <Text style={styles.num}>{ask.n}</Text> : null}
        <Inline text={askLine(ask.text)} style={styles.q} lines={2} />
      </View>
      {ask.options.length ? (
        <View style={styles.chips}>
          {ask.options.map((o, i) => {
            const on = pick === o.letter;
            const isStar = star === o.letter;
            return (
              <Press
                key={o.letter}
                onPress={() => {
                  haptic.tap();
                  onPick(ask.n, o.letter);
                }}
                onLongPress={() => {
                  haptic.tap();
                  onPeek(peek === o.letter ? null : o.letter);
                }}
                delayLongPress={350}
                pop={on}
                hitSlop={{ top: 4, bottom: 4 }}
                style={[styles.chip, isStar && !on && styles.chipStar, on && styles.chipOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${ask.n} ${o.letter}: ${plain(o.label)}${isStar ? ", its pick" : ""}`}
                accessibilityHint={shorts[i].cut ? "Hold to read all of it" : undefined}
              >
                <Text style={[styles.letter, on && styles.onInk]}>{o.letter}</Text>
                {shorts[i].short ? (
                  <Text style={[styles.chipText, on && styles.onInk]} numberOfLines={2}>
                    {shorts[i].short}
                  </Text>
                ) : null}
                {isStar ? <Text style={[styles.star, on && styles.onInk]}>★</Text> : null}
              </Press>
            );
          })}
        </View>
      ) : null}
      {peeked ? (
        <Pressable onPress={() => onPeek(null)} style={styles.peek} accessibilityRole="button" accessibilityLabel={`${peeked.letter}: ${plain(peeked.label)}. Tap to close`}>
          <Text style={styles.peekText}>
            <Text style={styles.letter}>{peeked.letter} </Text>
            <Inline text={peeked.label} />
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  asks: { gap: 12 },
  ask: { gap: 7 },
  qRow: { flexDirection: "row", gap: 7 },
  num: { color: C.muted, fontSize: T.label, lineHeight: 20, fontWeight: "700", fontVariant: ["tabular-nums"], minWidth: 12 },
  q: { flex: 1, color: C.text, fontSize: T.label, lineHeight: 20 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    maxWidth: "100%",
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: R.row,
    backgroundColor: C.raised,
    borderWidth: 1,
    borderColor: C.raised,
  },
  chipStar: { borderColor: C.accent },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  letter: { color: C.accent, fontSize: T.small, fontWeight: "800", fontFamily: MONO },
  chipText: { color: C.text, fontSize: T.small, lineHeight: 19, flexShrink: 1 },
  star: { color: C.accent, fontSize: T.note },
  onInk: { color: C.accentInk },
  peek: { backgroundColor: C.raised, borderRadius: R.row, paddingHorizontal: 12, paddingVertical: 9 },
  peekText: { color: C.text, fontSize: T.small, lineHeight: 20 },
});
