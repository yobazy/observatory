// A reply written as a card (S80), as the desktop's Reader draws it: a bold
// headline, the status dots as chips, a Needs you list whose numbered
// decisions have their lettered options as buttons (one per decision, the
// reply's own pick marked), a quiet Decline, Go ahead / Yes buttons for a
// card asking one yes/no question, Details folded, and the close verdict set
// apart at the foot. Once answered, the buttons show what you picked.
// S82: buttons give under the finger, a picked option pops, Details folds.
import { memo, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { DECLINE, suggested, type Ask, type Card, type Tone } from "@shared/nebula/replycard";
import { parseInline } from "@/lib/markdown";
import { quickReplies, picksLine, type Picks } from "@/nebula/replyCards";
import { haptic } from "@/lib/haptics";
import { alpha } from "@/lib/colors";
import { layoutNext } from "@/lib/motion";
import { Markdown } from "./Markdown";
import { Press } from "./Motion";
import { C, MONO, R, SLOP, TAP } from "@/theme";

export const TONE_COLOR: Record<Tone, string> = { done: C.done, wait: C.amber, bad: C.error, idle: C.idle };

/** Bold, italic and code in a line, without the block layout. */
export function Inline({ text, style, lines, ink }: { text: string; style?: object; lines?: number; ink?: string }) {
  const spans = useMemo(() => parseInline(text), [text]);
  return (
    <Text style={style} numberOfLines={lines}>
      {spans.map((s, i) => (
        <Text key={i} style={[s.bold && { fontWeight: "700" }, s.italic && { fontStyle: "italic" }, s.code && styles.code, s.code && ink ? { color: ink } : null]}>
          {s.text}
        </Text>
      ))}
    </Text>
  );
}

export interface CardProps {
  card: Card;
  /** Taps waiting to go, or (`answered`) what you answered with. */
  picks: Picks;
  answered: boolean;
  /** What a quick button sent, when that's how it was answered. */
  said?: string;
  /** Its buttons still answer it: the latest reply, nothing said since. */
  live: boolean;
  onPick?(ask: number, letter: string): void;
  /** Take every pick the reply recommends. */
  onSuggested?(picks: Picks): void;
  onQuick?(text: string): void;
  /** Just the decisions, as Home's row shows them. */
  compact?: boolean;
}

export const ReplyCard = memo(function ReplyCard(p: CardProps) {
  const { card, picks, answered, live, compact } = p;
  const [details, setDetails] = useState(false);
  const recommended = useMemo(() => suggested(card), [card]);
  const quick = useMemo(() => (live && !answered ? quickReplies(card) : []), [card, live, answered]);
  const canTap = live && !answered && !!p.onPick;
  const offer = canTap && !Object.keys(picks).length && Object.keys(recommended).length > 0 && p.onSuggested;
  return (
    <View style={styles.card}>
      {!compact && card.headline ? <Inline text={card.headline} style={styles.head} /> : null}
      {!compact && card.chips.length > 0 && (
        <View style={styles.chips}>
          {card.chips.map((c, i) => (
            <View key={i} style={[styles.chip, { backgroundColor: alpha(TONE_COLOR[c.tone], 0.12) }]}>
              <View style={[styles.dot, { backgroundColor: TONE_COLOR[c.tone] }]} />
              <Text style={styles.chipText}>{c.text}</Text>
            </View>
          ))}
        </View>
      )}
      {!compact && card.body ? <Markdown text={card.body} /> : null}
      {(card.asks.length > 0 || card.asksNote) && (
        <View style={[styles.needs, compact && styles.needsCompact]} accessibilityLabel="Needs you">
          {!compact && <Text style={styles.needsTitle}>Needs you</Text>}
          {card.asks.map((a) => (
            <AskView key={a.n} ask={a} pick={picks[a.n]} def={recommended[a.n]} canTap={canTap} answered={answered} onPick={p.onPick} small={compact} />
          ))}
          {quick.length > 0 && !compact && card.asksNote ? <Markdown text={card.asksNote} /> : null}
          {quick.length > 0 && p.onQuick && (
            <View style={styles.opts}>
              {quick.map((q, i) => (
                <Press key={q.label} onPress={() => p.onQuick!(q.text)} style={[styles.quick, i > 0 && styles.quickNo]} accessibilityRole="button" accessibilityLabel={`Answer: ${q.text}`}>
                  <Text style={[styles.quickText, i > 0 && { color: C.text }]}>{q.label}</Text>
                </Press>
              ))}
            </View>
          )}
          {answered && p.said ? <Text style={styles.saidLine}>You said: {p.said}</Text> : null}
          {offer ? (
            <Pressable
              onPress={() => {
                haptic.tap();
                p.onSuggested!(recommended);
              }}
              style={styles.suggest}
              hitSlop={SLOP}
              accessibilityRole="button"
            >
              <Text style={styles.suggestText}>Take its picks: {picksLine(recommended)}</Text>
            </Pressable>
          ) : null}
          {!compact && card.asksNote && !quick.length ? <Markdown text={card.asksNote} /> : null}
        </View>
      )}
      {!compact && card.details ? (
        <View>
          <Pressable
            onPress={() => {
              layoutNext();
              setDetails(!details);
            }}
            style={styles.fold} accessibilityRole="button" accessibilityState={{ expanded: details }}>
            <Text style={styles.foldText}>{details ? "▾" : "▸"} Details</Text>
          </Pressable>
          {details ? <Markdown text={card.details} /> : null}
        </View>
      ) : null}
      {!compact && card.verdict ? (
        <View style={styles.verdict}>
          <View style={[styles.dot, { backgroundColor: TONE_COLOR[card.verdict.tone] }]} />
          <Inline text={card.verdict.text} style={[styles.verdictText, { color: TONE_COLOR[card.verdict.tone] }]} />
        </View>
      ) : null}
    </View>
  );
});

/** One numbered decision and its options. */
function AskView({
  ask,
  pick,
  def,
  canTap,
  answered,
  onPick,
  small,
}: {
  ask: Ask;
  pick?: string;
  def?: string;
  canTap: boolean;
  answered: boolean;
  onPick?(ask: number, letter: string): void;
  small?: boolean;
}) {
  const tap = (letter: string) => {
    if (!canTap) return;
    haptic.tap();
    onPick?.(ask.n, letter);
  };
  if (ask.superseded)
    return (
      <Text style={[styles.askText, { color: C.faint }]}>
        {ask.n}. {ask.text.split("\n")[0]} <Text style={{ fontStyle: "italic" }}>(asked again later)</Text>
      </Text>
    );
  return (
    <View style={styles.ask}>
      <View style={styles.askHead}>
        <Text style={styles.num}>{ask.n}.</Text>
        <View style={{ flex: 1 }}>
          <Markdown text={ask.text} />
          {ask.revised ? <Text style={styles.revised}>revised</Text> : null}
        </View>
      </View>
      {ask.options.length > 0 && (
        <View style={styles.opts}>
          {ask.options.map((o) => {
            const on = pick === o.letter;
            const isDef = !pick && def === o.letter && !answered;
            return (
              <Press
                key={o.letter}
                onPress={() => tap(o.letter)}
                disabled={!canTap}
                pop={on && !answered}
                style={[styles.opt, small && styles.optSmall, isDef && styles.optDef, on && (answered ? styles.optSent : styles.optOn), !on && answered && { opacity: 0.45 }]}
                accessibilityRole="button"
                accessibilityState={{ selected: on, disabled: !canTap }}
                accessibilityLabel={`${ask.n} ${o.letter}: ${o.label}${isDef ? ", its pick" : ""}`}
              >
                <Text style={[styles.letter, on && !answered && { color: C.accentInk }]}>
                  {on && answered ? "✓ " : ""}
                  {o.letter}
                </Text>
                {o.label ? <Inline text={o.label} style={[styles.optText, small && { fontSize: 14 }, on && !answered && { color: C.accentInk }]} ink={on && !answered ? C.accentInk : undefined} /> : null}
              </Press>
            );
          })}
          {canTap && (
            <Press onPress={() => tap(DECLINE)} pop={pick === DECLINE} style={[styles.decline, pick === DECLINE && styles.declineOn]} accessibilityRole="button" accessibilityLabel={`${ask.n}: decline`}>
              <Text style={[styles.declineText, pick === DECLINE && { color: C.text }]}>Decline</Text>
            </Press>
          )}
          {answered && pick === DECLINE ? <Text style={styles.declineText}>Declined</Text> : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  head: { color: C.text, fontSize: 17, lineHeight: 23, fontWeight: "700" },
  code: { fontFamily: MONO, fontSize: 14, color: C.accent },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: R.pill, paddingHorizontal: 10, paddingVertical: 4 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  chipText: { color: C.text, fontSize: 13 },
  needs: { gap: 12, backgroundColor: C.panel, borderRadius: R.card, borderWidth: StyleSheet.hairlineWidth, borderColor: alpha(C.waiting, 0.35), padding: 12 },
  needsCompact: { backgroundColor: "transparent", borderWidth: 0, padding: 0, gap: 10 },
  needsTitle: { color: C.waiting, fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6 },
  ask: { gap: 8 },
  askHead: { flexDirection: "row", gap: 6 },
  num: { color: C.muted, fontSize: 16, lineHeight: 23, fontWeight: "700", minWidth: 18 },
  askText: { fontSize: 15, lineHeight: 21 },
  revised: { color: C.amber, fontSize: 12, fontWeight: "600" },
  opts: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  opt: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: TAP,
    maxWidth: "100%",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: R.row,
    backgroundColor: C.raised,
    borderWidth: 1,
    borderColor: C.line,
  },
  optSmall: { minHeight: TAP, paddingVertical: 5, paddingHorizontal: 10 },
  optDef: { borderColor: alpha(C.accent, 0.7), borderStyle: "dashed" },
  optOn: { backgroundColor: C.accent, borderColor: C.accent },
  optSent: { backgroundColor: alpha(C.done, 0.18), borderColor: alpha(C.done, 0.6) },
  letter: { color: C.accent, fontSize: 15, fontWeight: "800", fontFamily: MONO },
  optText: { color: C.text, fontSize: 15, lineHeight: 20, flexShrink: 1 },
  decline: { minHeight: TAP, justifyContent: "center", paddingHorizontal: 10, borderRadius: R.row },
  declineOn: { backgroundColor: C.raised },
  declineText: { color: C.faint, fontSize: 14 },
  quick: { minHeight: TAP, minWidth: 96, alignItems: "center", justifyContent: "center", paddingHorizontal: 18, borderRadius: R.pill, backgroundColor: C.accent },
  quickNo: { backgroundColor: C.raised },
  quickText: { color: C.accentInk, fontSize: 16, fontWeight: "800" },
  saidLine: { color: C.done, fontSize: 14 },
  suggest: { alignSelf: "flex-start", paddingVertical: 4 },
  suggestText: { color: C.accent, fontSize: 14, fontWeight: "600" },
  fold: { paddingVertical: 6 },
  foldText: { color: C.muted, fontSize: 14, fontWeight: "600" },
  verdict: { flexDirection: "row", alignItems: "center", gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 10 },
  verdictText: { fontSize: 15, fontWeight: "600", flexShrink: 1 },
});
