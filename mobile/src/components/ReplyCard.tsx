// A reply written as a card (S80), as the desktop's Reader draws it: a bold
// headline, the status dots as chips, a Needs you list whose numbered
// decisions have their lettered options as buttons (one per decision, the
// reply's own pick marked), a quiet Decline, Go ahead / Yes buttons for a
// card asking one yes/no question, Details folded, and the close verdict set
// apart at the foot. Once answered, the buttons show what you picked.
// S82: buttons give under the finger, a picked option pops, Details folds.
// Decisions round 2: the options read as the Decisions cards' do (shared
// `Options`, DecisionChips.tsx): each whole but clamped to two lines,
// without the reply's "(recommended …)", its pick starred, the whole on a
// hold; and the same main button (CardSend.tsx): "Send ★ 1 B · 2 A" held a
// moment with Undo, or "Use its 2 ★ picks". Round 3: sizes from theme.ts's T
// and LH, as the Decisions cards'; an answer held when the app was closed
// says it wasn't sent. Calm-down round 2: a long ask shows two lines with
// "more"; "Keep open: waiting on 1 to 3" is left out under a Needs you box
// that already says so.
import { memo, useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { suggested, type Ask, type Card, type Tone } from "@shared/nebula/replycard";
import { parseInline } from "@/lib/markdown";
import { quickReplies, type Picks } from "@/nebula/replyCards";
import { mainOf } from "@/nebula/decisionView";
import type { Later } from "@/nebula/laterSend";
import { alpha } from "@/lib/colors";
import { layoutNext } from "@/lib/motion";
import { ReplyMd } from "./blocks/ReplyMd";
import { useBlockHome } from "./blocks/context";
import { alongWith } from "@/nebula/replyBlocks";
import { onHeld } from "@shared/nebula/blockHeld";
import { partsOf, withoutFences } from "@shared/nebula/replyBlocks";
import { Markdown } from "./Markdown";
import { Press } from "./Motion";
import { Options } from "./DecisionChips";
import { Land } from "./Arrival";
import { chipDelay } from "@/lib/glide";
import { HeldRow, MainButton, type Main } from "./CardSend";
import { C, LH, MONO, R, T, TAP } from "@/theme";
import { Chevron } from "@/components/icons/Chevron";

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
  /** The main button before you've picked ("Send ★ 1 B · 2 A", "Use its 2 ★
   *  picks") and its answer held with Undo (the reader). */
  hold?: { later: Later | null; unsent?: boolean; onMain(m: Main): void; onNow(): void; onUndo(): void };
  onQuick?(text: string): void;
  /** Just the decisions, as Home's row shows them. */
  compact?: boolean;
  /** Just in (S106): its chips, then its Needs you, follow it 60 ms apart. */
  land?: boolean;
}

export const ReplyCard = memo(function ReplyCard(p: CardProps) {
  const { card, picks, answered, live, compact } = p;
  const [details, setDetails] = useState(false);
  const recommended = useMemo(() => suggested(card), [card]);
  const quick = useMemo(() => (live && !answered ? quickReplies(card) : []), [card, live, answered]);
  const canTap = live && !answered && !!p.onPick;
  // With something put in its forms or lists, the bar under the thread sends it all.
  const { id } = useBlockHome();
  const filled = useSyncExternalStore(onHeld, () => canTap && !!alongWith(id, card, "").text);
  const main = canTap && p.hold && !Object.keys(picks).length && !filled ? mainOf(card, {}, false) : null;
  const needs = card.asks.length > 0 || !!card.asksNote;
  return (
    <View style={styles.card}>
      {!compact && card.headline ? <Inline text={card.headline} style={styles.head} /> : null}
      {!compact && card.chips.length > 0 && (
        <View style={styles.chips}>
          {card.chips.map((c, i) => (
            <Land key={i} on={!!p.land} delay={chipDelay(i)}>
              <View style={[styles.chip, { backgroundColor: alpha(TONE_COLOR[c.tone], 0.12) }]}>
                <View style={[styles.dot, { backgroundColor: TONE_COLOR[c.tone] }]} />
                <Text style={styles.chipText}>{c.text}</Text>
              </View>
            </Land>
          ))}
        </View>
      )}
      {!compact && card.body ? <ReplyMd text={card.body} /> : null}
      {needs && (
        <Land on={!!p.land} delay={chipDelay(card.chips.length)}>
        <View style={[styles.needs, compact && styles.needsCompact]} accessibilityLabel="Needs you">
          {!compact && <Text style={styles.needsTitle}>Needs you</Text>}
          {card.asks.map((a) => (
            <AskView key={a.n} ask={a} pick={picks[a.n]} def={recommended[a.n]} canTap={canTap} answered={answered} onPick={p.onPick} small={compact} />
          ))}
          {quick.length > 0 && !compact && card.asksNote ? <ReplyMd text={card.asksNote} /> : null}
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
          {canTap && p.hold?.unsent && !p.hold.later ? <Text style={styles.unsent}>Not sent while the app was away.</Text> : null}
          {canTap && p.hold?.later ? (
            <HeldRow later={p.hold.later} onNow={p.hold.onNow} onUndo={p.hold.onUndo} />
          ) : main && p.hold ? (
            <View style={styles.mainRow}>
              <MainButton main={main} onPress={() => p.hold!.onMain(main)} />
            </View>
          ) : null}
          {!compact && card.asksNote && !quick.length ? <ReplyMd text={card.asksNote} /> : null}
        </View>
        </Land>
      )}
      {!compact && card.details ? (
        <View>
          <Pressable
            onPress={() => {
              layoutNext();
              setDetails(!details);
            }}
            style={({ pressed }) => [styles.fold, pressed && { opacity: 0.6 }]}
            accessibilityRole="button"
            accessibilityState={{ expanded: details }}
          >
            <Chevron open={details} color={C.muted} />
            <Text style={styles.foldText}>Details</Text>
          </Pressable>
          {details ? <ReplyMd text={card.details} /> : null}
        </View>
      ) : null}
      {!compact && card.verdict && !(needs && card.verdict.tone === "wait") ? (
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
}: {
  ask: Ask;
  pick?: string;
  def?: string;
  canTap: boolean;
  answered: boolean;
  onPick?(ask: number, letter: string): void;
  small?: boolean;
}) {
  if (ask.superseded)
    return (
      <Text style={[styles.askText, { color: C.faint }]}>
        {ask.n}. {withoutFences(ask.text).split("\n")[0]} <Text style={{ fontStyle: "italic" }}>(asked again later)</Text>
      </Text>
    );
  return (
    <View style={styles.ask}>
      <View style={styles.askHead}>
        <Text style={styles.num}>{ask.n}.</Text>
        <View style={{ flexGrow: 1, flexShrink: 1 }}>
          <AskText text={ask.text} />
          {ask.revised ? <Text style={styles.revised}>revised</Text> : null}
        </View>
      </View>
      <Options ask={ask} pick={pick} star={def} canTap={canTap} answered={answered} decline onPick={onPick} />
    </View>
  );
}

/** A long ask's first two lines; "more" shows it all. */
const LONG = 110;
function AskText({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  // A block in it is drawn, never folded to a line of its text.
  if (partsOf(text).some((x) => "block" in x)) return <ReplyMd text={text} />;
  const long = text.length > LONG || text.trim().includes("\n");
  if (!long || all) return <Markdown text={text} />;
  return (
    <Pressable
      onPress={() => {
        layoutNext();
        setAll(true);
      }}
      accessibilityRole="button"
      accessibilityLabel={`${text.replace(/\*\*|__|`/g, "")}`}
      accessibilityHint="Shows all of it"
    >
      <Inline text={text.replace(/\s*\n\s*/g, " ")} style={styles.askLine} lines={2} />
      <Text style={styles.more}>more</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  head: { color: C.text, fontSize: T.title, lineHeight: LH.title, fontWeight: "700" },
  code: { fontFamily: MONO, fontSize: T.small, color: C.accent },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: R.pill, paddingHorizontal: 10, paddingVertical: 4 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  chipText: { color: C.text, fontSize: T.note, lineHeight: LH.note },
  needs: { gap: 12, backgroundColor: C.panel, borderRadius: R.card, borderWidth: StyleSheet.hairlineWidth, borderColor: alpha(C.waiting, 0.35), padding: 12 },
  needsCompact: { backgroundColor: "transparent", borderWidth: 0, padding: 0, gap: 10 },
  needsTitle: { color: C.waiting, fontSize: T.label, fontWeight: "600" },
  ask: { gap: 8 },
  askHead: { flexDirection: "row", gap: 6 },
  // LH.title is Markdown's paragraph line height (16/23): the number sits
  // on the question's first line.
  num: { color: C.muted, fontSize: T.body, lineHeight: LH.title, fontWeight: "700", minWidth: 18 },
  askText: { fontSize: T.label, lineHeight: LH.label },
  askLine: { color: C.text, fontSize: T.body, lineHeight: LH.title },
  more: { color: C.muted, fontSize: T.small, fontWeight: "600", marginTop: 2 },
  revised: { color: C.amber, fontSize: T.caption, fontWeight: "600" },
  opts: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  quick: { minHeight: TAP, minWidth: 96, alignItems: "center", justifyContent: "center", paddingHorizontal: 18, borderRadius: R.pill, backgroundColor: C.accent },
  quickNo: { backgroundColor: C.raised },
  quickText: { color: C.accentInk, fontSize: T.body, fontWeight: "700" },
  mainRow: { flexDirection: "row" },
  saidLine: { color: C.done, fontSize: T.small, lineHeight: LH.small },
  unsent: { color: C.amber, fontSize: T.small, lineHeight: LH.small },
  fold: { flexDirection: "row", alignItems: "center", gap: 7, minHeight: TAP },
  foldText: { color: C.muted, fontSize: T.small, fontWeight: "600" },
  verdict: { flexDirection: "row", alignItems: "center", gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 10 },
  verdictText: { fontSize: T.label, lineHeight: LH.label, fontWeight: "600", flexShrink: 1 },
});
