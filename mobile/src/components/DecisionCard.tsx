// One decision on the Decisions tab (S83), answered where it is: a reply's
// card with its lettered options and a Send of its own (S80's taps, shared
// with the reader), or a prompt in the thread's terminal with its buttons
// and Type into terminal (S78's panel). Its head says where it is (the
// project's icon and name, the machine when there's more than one, the
// thread) and how long it's waited, and opens the thread. Answered, it goes
// up and out; swiped left (or ⋯ › Put away) it slides off and stays away.
// S84: an answer shows as Sending… the moment it's tapped and the card goes
// once it reached the terminal; one that couldn't go says Not sent, with
// Retry and Edit.
// Still under Reduce Motion: it just goes.
import { memo, useMemo, useRef, type ReactNode } from "react";
import { Animated, Easing, PanResponder, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import type { Decision } from "@/nebula/decisions";
import { relativeTime } from "@shared/nebula/age";
import { pick, sendPicks, sendQuick, setTaps, tapsOf, useTaps } from "@/nebula/cardPicks";
import { draftOf, useDraft } from "@/nebula/drafts";
import { useOutbox } from "@/nebula/outbox";
import { useHost } from "@/nebula/store";
import { liveAsks, picksLine, quickReplies } from "@/nebula/replyCards";
import { readAsk, screenEvery, WAITING_EVERY_MS } from "@/nebula/terminalAsk";
import { useScreen } from "@/nebula/useScreen";
import { threadHref } from "@/nebula/routes";
import { sent as sentToast } from "@/nebula/toast";
import { typeInto } from "./ReplyEntry";
import { Inline, ReplyCard } from "./ReplyCard";
import { AskPanel } from "./AskPanel";
import { OutNote, outWords, StuckActs } from "./Outgoing";
import { Markdown } from "./Markdown";
import { Press, Skeleton } from "./Motion";
import { haptic } from "@/lib/haptics";
import { DUR } from "@/lib/joy";
import { native, useReduceMotion } from "@/lib/motion";
import { C, R, TAP } from "@/theme";

/** How far left a swipe goes before letting go puts it away. */
const SWIPE_AWAY = 110;

export const DecisionCard = memo(function DecisionCard({
  d,
  now,
  machine,
  mark,
  onMore,
  onAnswered,
  onPutAway,
}: {
  d: Decision;
  now: number;
  /** The machine's name, when there's more than one. */
  machine?: string;
  /** The project's icon. */
  mark?: ReactNode;
  onMore(): void;
  /** It went: take it from the list. */
  onAnswered(): void;
  onPutAway(): void;
}) {
  const still = useReduceMotion();
  const x = useRef(new Animated.Value(0)).current;
  const out = useRef(new Animated.Value(0)).current;
  const going = useRef(false);

  /** Up and out (answered) or off to the left (put away), then gone. */
  const leave = (how: "answered" | "away") => {
    if (going.current) return;
    going.current = true;
    const done = how === "answered" ? onAnswered : onPutAway;
    if (still) return done();
    const run = how === "answered" ? Animated.timing(out, { toValue: 1, duration: DUR.base, easing: Easing.in(Easing.quad), useNativeDriver: native }) : Animated.timing(x, { toValue: -480, duration: DUR.base, easing: Easing.in(Easing.quad), useNativeDriver: native });
    run.start(() => done());
  };
  // The swipe, made once, reaches this render's.
  const leaving = useRef(leave);
  leaving.current = leave;

  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 14 && Math.abs(g.dx) > Math.abs(g.dy) * 1.6,
        onPanResponderMove: (_, g) => x.setValue(Math.min(0, g.dx)),
        onPanResponderRelease: (_, g) => {
          if (g.dx < -SWIPE_AWAY || g.vx < -0.9) {
            haptic.tap();
            leaving.current("away");
          } else Animated.spring(x, { toValue: 0, useNativeDriver: native }).start();
        },
        onPanResponderTerminate: () => Animated.spring(x, { toValue: 0, useNativeDriver: native }).start(),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const { agent } = d;
  const where = [d.project?.name, machine].filter(Boolean).join(" · ");
  const lift = out.interpolate({ inputRange: [0, 1], outputRange: [0, -18] });
  const fade = out.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const reveal = x.interpolate({ inputRange: [-SWIPE_AWAY, -20, 0], outputRange: [1, 0, 0], extrapolate: "clamp" });
  return (
    <View style={styles.slot}>
      <Animated.View style={[styles.under, { opacity: reveal }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Text style={styles.underText}>Put away</Text>
      </Animated.View>
      <Animated.View {...swipe.panHandlers} style={[styles.card, { opacity: fade, transform: [{ translateX: x }, { translateY: lift }] }]}>
        <View style={styles.head}>
          <Pressable
            style={({ pressed }) => [styles.headMain, pressed && { opacity: 0.6 }]}
            onPress={() => {
              haptic.tap();
              router.push(threadHref(d.hostId, agent.id));
            }}
            accessibilityRole="button"
            accessibilityLabel={`Open ${agent.name}${where ? `, ${where}` : ""}, waiting ${relativeTime(agent.status_changed_at, now)}`}
          >
            <View style={styles.whereRow}>
              {mark}
              <Text style={styles.where} numberOfLines={1}>
                {where}
              </Text>
              <Text style={styles.age}>{relativeTime(agent.status_changed_at, now)}</Text>
            </View>
            <Text style={styles.title} numberOfLines={2}>
              {agent.name}
            </Text>
          </Pressable>
          <Pressable onPress={onMore} hitSlop={12} style={styles.more} accessibilityRole="button" accessibilityLabel={`${agent.name}: more`}>
            <Text style={styles.moreText}>⋯</Text>
          </Pressable>
        </View>
        {d.w.prompt ? <PromptBody d={d} onAnswered={() => leave("answered")} /> : <CardBody d={d} onAnswered={() => leave("answered")} />}
      </Animated.View>
    </View>
  );
});

/** A prompt in its terminal: what it said before it, then the prompt's own
 *  buttons, read off its screen every moment while it waits. */
function PromptBody({ d, onAnswered }: { d: Decision; onAnswered(): void }) {
  // As the reader reads it: every moment while it waits, from the screen in front only.
  const every = screenEvery(d.agent, WAITING_EVERY_MS);
  const { screen, fresh } = useScreen(d.hostId, d.agent, every !== null, every ?? undefined);
  const ask = useMemo(() => (screen ? readAsk(screen) : null), [screen]);
  const said = d.w.said.trim().split(/\n\s*\n/).pop()?.trim();
  return (
    <View style={styles.body}>
      <Text style={styles.kind}>Waiting in its terminal</Text>
      {said ? (
        <Text style={styles.said} numberOfLines={3}>
          {said.replace(/\*\*|__|`/g, "")}
        </Text>
      ) : null}
      {screen === undefined ? (
        <Skeleton rows={1} label="Reading its terminal" />
      ) : ask ? (
        <View style={styles.panel}>
          <AskPanel hostId={d.hostId} agent={d.agent} ask={ask} fresh={fresh} onAnswered={onAnswered} />
        </View>
      ) : (
        <Text style={styles.said}>Its terminal isn't running. Open the thread to wake it.</Text>
      )}
    </View>
  );
}

/** A reply's card: its decisions to tap, its Go ahead / Yes, and a note,
 *  sent as one reply with this card's Send. */
function CardBody({ d, onAnswered }: { d: Decision; onAnswered(): void }) {
  const card = d.w.card!;
  const key = d.key;
  const taps = useTaps(key);
  // The note is the thread's reply box (as the reader's answer bar has it),
  // so Edit after a failure puts it back here (S84).
  const [note, setNote] = useDraft(key);
  const picks = useMemo(() => (taps?.n === d.w.n ? taps.picks : {}), [taps, d.w.n]);
  const line = picksLine(picks);
  const lettered = liveAsks(card).length > 0;
  const quick = quickReplies(card).length > 0;
  const deliver = typeInto(d.hostId, d.agent);
  const ready = !!line || !!note.trim();
  // S84: what was sent from here, from the tap: Sending…, then Sent (and
  // the card goes), or Not sent with Retry and Edit.
  const out = useOutbox(d.hostId, d.agent.id).find((i) => i.card === d.w.n);
  const host = useHost(d.hostId);

  // Taken at the tap: the picks and the note leave the card in the same
  // moment; it goes once the answer reached the terminal.
  const send = () => {
    const now = tapsOf(key);
    const picked = now?.n === d.w.n ? now.picks : {};
    const said = picksLine(picked);
    const text = draftOf(key);
    if (!said && !text.trim()) return;
    haptic.press();
    setNote("");
    sendPicks(d.hostId, d.agent, { n: d.w.n, card }, picked, text, deliver, undefined, () => {
      haptic.ok();
      sentToast(said ? `Sent ${said}${text.trim() ? " + note" : ""}` : "Sent");
      onAnswered();
    });
  };
  const answerQuick = (text: string) => {
    haptic.press();
    sendQuick(d.hostId, d.agent, d.w.n, text, deliver, () => {
      haptic.ok();
      sentToast(`Sent ${text}`);
      onAnswered();
    });
  };

  // The question itself when it's only in the Needs you note ("Shall I
  // merge #12?"): above the buttons; a note beside lettered ones: below.
  const noteText = card.asksNote.trim();
  return (
    <View style={styles.body}>
      {card.headline ? <Inline text={card.headline} style={styles.headline} /> : null}
      {noteText && !card.asks.length ? <Markdown text={noteText} /> : null}
      <ReplyCard
        compact
        card={card}
        picks={picks}
        answered={false}
        live
        onPick={(a, letter) => pick(key, d.w.n, a, letter)}
        onSuggested={(p) => setTaps(key, d.w.n, p)}
        onQuick={(text) => answerQuick(text)}
      />
      {noteText && card.asks.length ? <Markdown text={noteText} /> : null}
      {d.w.earlier.length ? (
        <Text style={styles.said}>
          Also {d.w.earlier.reduce((k, e) => k + e.asks.length, 0)} left open earlier: open the thread for {d.w.earlier.length === 1 ? "it" : "them"}.
        </Text>
      ) : null}
      {out ? (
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
      ) : !quick || lettered ? (
        <View style={styles.sendRow}>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder={lettered ? "Add a note" : `Reply to ${d.agent.name}`}
            placeholderTextColor={C.faint}
            style={styles.note}
            multiline
            accessibilityLabel={lettered ? "A note with your answers" : `Reply to ${d.agent.name}`}
          />
          <Press
            onPress={send}
            disabled={!ready}
            style={[styles.send, !ready && styles.sendIdle]}
            accessibilityRole="button"
            accessibilityState={{ disabled: !ready }}
            accessibilityLabel={line ? `Send ${line} to ${d.agent.name}` : `Send to ${d.agent.name}`}
          >
            <Text style={[styles.sendText, !ready && { color: C.faint }]}>{line ? `Send ${line}` : "Send"}</Text>
          </Press>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { marginHorizontal: 12, marginBottom: 12 },
  under: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, borderRadius: R.card, backgroundColor: C.raised, alignItems: "flex-end", justifyContent: "center", paddingRight: 22 },
  underText: { color: C.muted, fontSize: 15, fontWeight: "700" },
  card: { backgroundColor: C.panel, borderRadius: R.card, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line, overflow: "hidden" },
  head: { flexDirection: "row", alignItems: "flex-start" },
  headMain: { flex: 1, paddingLeft: 14, paddingTop: 12, paddingBottom: 6, gap: 3 },
  whereRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  where: { color: C.muted, fontSize: 13, fontWeight: "600", flexShrink: 1 },
  age: { color: C.faint, fontSize: 13, marginLeft: "auto", fontVariant: ["tabular-nums"] },
  title: { color: C.text, fontSize: 17, fontWeight: "700" },
  more: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 6 },
  moreText: { color: C.muted, fontSize: 20 },
  body: { paddingHorizontal: 14, paddingBottom: 14, gap: 10 },
  kind: { color: C.waiting, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5 },
  said: { color: C.muted, fontSize: 14, lineHeight: 19 },
  headline: { color: C.text, fontSize: 15, lineHeight: 20, fontWeight: "600" },
  // The panel draws its own band; inside a card it sits flush.
  panel: { marginHorizontal: -14, marginBottom: -14 },
  sendRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  note: { flex: 1, minHeight: 42, maxHeight: 120, color: C.text, fontSize: 15, backgroundColor: C.raised, borderRadius: 21, paddingHorizontal: 14, paddingTop: 11, paddingBottom: 10 },
  send: { minHeight: TAP, minWidth: 74, paddingHorizontal: 16, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center" },
  sendIdle: { backgroundColor: C.raised },
  sendText: { color: C.accentInk, fontSize: 15, fontWeight: "800" },
  going: { color: C.muted, fontSize: 14, fontWeight: "600" },
  goingRow: { gap: 6 },
});
