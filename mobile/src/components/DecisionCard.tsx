// One decision on the Decisions tab (S83), answered where it is: a reply's
// card (DecisionReply.tsx: its decisions as chips and one main button) or
// a prompt in the thread's terminal with its buttons and Type into terminal
// (S78's panel). Its head says where it is (the project's icon and name,
// the machine when there's more than one, the thread) and how long it's
// waited, and opens the thread. Answered, it goes up and out; swiped left
// (or ⋯ › Put away) it slides off and stays away. Decisions round 1: swiped
// right, it sends its main answer (what you picked, else the reply's own
// picks) after a moment with Undo, and springs back to show it. Still
// under Reduce Motion: it just goes. Round 2: the question leads; where it
// is (project · machine · thread · how long) is one muted line above it; a
// flick acts only once it has gone half the way; VoiceOver has Send and Put
// away as actions on the card's head, since it can't swipe. Calm-down
// round 1: the head is the project's mark, the thread's name and how long,
// the machine a small tag after the name; a prompt's card says what it was
// doing, muted, then the prompt, with no "In its terminal" word.
import { useWorkName } from "@/nebula/items";
import { useMachines } from "@/nebula/fleet";
import { memo, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { router } from "expo-router";
import type { Decision } from "@/nebula/decisions";
import { relativeTime } from "@shared/nebula/age";
import { since } from "@shared/nebula/waiting";
import { tapsOf, useTaps } from "@/nebula/cardPicks";
import { useLater } from "@/nebula/laterSend";
import { useOutbox } from "@/nebula/outbox";
import { onLeave, swipeSend } from "@/nebula/decisionSend";
import { SWIPE } from "@/nebula/decisionView";
import { readAsk, screenEvery, WAITING_EVERY_MS } from "@/nebula/terminalAsk";
import { useScreen } from "@/nebula/useScreen";
import { threadHref } from "@/nebula/routes";
import { track } from "@/metrics/track";
import { AskPanel } from "./AskPanel";
import { DecisionReply } from "./DecisionReply";
import { Skeleton } from "./Motion";
import { HoldArea, HoldItems } from "./HoldMenu";
import type { SheetAction } from "./Sheet";
import { MoreButton } from "./MoreButton";
import { ProjectMark, type MarkPlace } from "./ProjectMark";
import { sameProps } from "@/lib/same";
import { haptic } from "@/lib/haptics";
import { DUR } from "@/lib/joy";
import { useReduceMotion } from "@/lib/motion";
import { useSwipe } from "@/lib/swipe";
import { C, LH, R, T } from "@/theme";

export const DecisionCard = memo(function DecisionCard({
  d,
  now,
  machine,
  project,
  places,
  onMore,
  menu,
  onAnswered,
  onPutAway,
}: {
  d: Decision;
  now: number;
  /** The machine's name, when there's more than one. */
  machine?: string;
  /** Its project's name and places, for its icon. */
  project?: string;
  places?: MarkPlace[];
  onMore(d: Decision): void;
  /** Its actions, for the menu its head opens when held. */
  menu(d: Decision): SheetAction[][];
  /** It went: take it from the list. */
  onAnswered(d: Decision): void;
  onPutAway(d: Decision): void;
}) {
  // A review asks for the work it's of (S161).
  const work = useWorkName(useMachines())(d.hostId, d.agent);
  const still = useReduceMotion();
  // For VoiceOver's Send action: what the card would send now.
  const taps = useTaps(d.key);
  useLater(d.id);
  useOutbox(d.hostId, d.agent.id);
  const out = useSharedValue(0);
  const going = useRef(false);
  const [open, setOpen] = useState(false);

  // VoiceOver can't swipe: the same two as actions on the card's head.
  const sendAct = swipeSend(d, taps?.n === d.w.n ? taps.picks : {});
  const swipe = useSwipe({
    left: true,
    right: !!sendAct,
    onAct: (side) => {
      track("action", "decisions.swipe", { kind: side }, d.hostId);
      if (side === "left") {
        going.current = true;
        return haptic.tap();
      }
      // What it sends now, read at the moment it's let go.
      const t = tapsOf(d.key);
      swipeSend(d, t?.n === d.w.n ? t.picks : {})?.go();
    },
    onGone: () => onPutAway(d),
  });

  /** Up and out (answered) or off to the left (put away), then gone. */
  const leave = (how: "answered" | "away") => {
    if (going.current) return;
    going.current = true;
    if (how === "away") return swipe.leave();
    const done = () => onAnswered(d);
    if (still) return done();
    out.set(
      withTiming(1, { duration: DUR.base, easing: Easing.in(Easing.quad) }, () => {
        "worklet";
        scheduleOnRN(done);
      }),
    );
  };
  const leaving = useRef(leave);
  leaving.current = leave;
  useEffect(() => onLeave(d.id, () => leaving.current("answered")), [d.id]);

  const { x } = swipe;
  const card = useAnimatedStyle(() => ({ opacity: 1 - out.value, transform: [{ translateX: x.value }, { translateY: -18 * out.value }] }));
  const showLeft = useAnimatedStyle(() => ({ opacity: interpolate(x.value, [-SWIPE, -20, 0], [1, 0, 0], "clamp") }));
  const showRight = useAnimatedStyle(() => ({ opacity: interpolate(x.value, [0, 20, SWIPE], [0, 0, 1], "clamp") }));

  const { agent } = d;
  const where = [work.review ? `${work.name}, its review` : work.name, d.project?.name, machine ? `on ${machine}` : null].filter(Boolean).join(", ");
  const age = relativeTime(since(d.w), now);
  const actions = [...(sendAct ? [{ name: "send", label: sendAct.label.replace("★ ", "its picks: ").replace(/ · /g, ", ") }] : []), { name: "putAway", label: "Put away" }];
  return (
    <View style={styles.slot}>
      <Animated.View style={[styles.under, styles.underLeft, showLeft]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Text style={styles.underText}>Put away</Text>
      </Animated.View>
      {sendAct ? (
        <Animated.View style={[styles.under, styles.underRight, showRight]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={[styles.underText, { color: C.accentInk }]}>{sendAct.label}</Text>
        </Animated.View>
      ) : null}
      <GestureDetector gesture={swipe.gesture}>
      <Animated.View style={[styles.card, card]}>
        <HoldArea items={() => <HoldItems groups={menu(d)} />}>
        <View style={styles.head}>
          <Pressable
            style={({ pressed }) => [styles.headMain, pressed && { opacity: 0.6 }]}
            onPress={() => {
              haptic.tap();
              router.push(threadHref(d.hostId, agent.id));
            }}
            accessibilityRole="button"
            accessibilityLabel={`Open ${where}, waiting ${age}`}
            accessibilityActions={actions}
            onAccessibilityAction={(e) => {
              if (e.nativeEvent.actionName === "send") sendAct?.go();
              else if (e.nativeEvent.actionName === "putAway") leave("away");
            }}
          >
            <View style={styles.whereRow}>
              {project && places ? <ProjectMark name={project} places={places} size={20} /> : null}
              <Text style={styles.name} numberOfLines={1}>
                {work.name}
                {work.review ? <Text style={styles.age}> · its review</Text> : null}
              </Text>
              {machine ? (
                <Text style={styles.machine} numberOfLines={1}>
                  {machine}
                </Text>
              ) : null}
              <Text style={styles.age}>{age}</Text>
            </View>
          </Pressable>
          <View style={styles.more}>
            <MoreButton label={`${agent.name}: more`} onPress={() => onMore(d)} />
          </View>
        </View>
        </HoldArea>
        {d.w.prompt ? <PromptBody d={d} onAnswered={() => leave("answered")} /> : <DecisionReply d={d} open={open} onOpen={setOpen} onAnswered={() => leave("answered")} />}
      </Animated.View>
      </GestureDetector>
    </View>
  );
}, sameProps);

const askOf = (lines: string[]) => ({ ask: readAsk(lines) });

/** A prompt in its terminal: what it said before it, then the prompt's own
 *  buttons, read off its screen every moment while it waits. */
function PromptBody({ d, onAnswered }: { d: Decision; onAnswered(): void }) {
  // As the reader reads it: every moment while it waits, from the screen in front only.
  const every = screenEvery(d.agent, WAITING_EVERY_MS);
  const { screen, fresh } = useScreen(d.hostId, d.agent, every !== null, every ?? undefined, askOf);
  const ask = screen?.ask ?? null;
  const said = d.w.said
    .trim()
    .split(/\n\s*\n/)
    .pop()
    ?.trim();
  return (
    <View style={styles.body}>
      {said ? (
        <Text style={styles.said} numberOfLines={2}>
          {said.replace(/\*\*|__|`/g, "")}
        </Text>
      ) : null}
      {screen === undefined ? (
        <Skeleton rows={1} label="Reading its terminal" />
      ) : ask ? (
        <View style={styles.panel}>
          <AskPanel hostId={d.hostId} agent={d.agent} ask={ask} fresh={fresh} onAnswered={onAnswered} compact />
        </View>
      ) : (
        <Text style={styles.said}>{screen ? "What it asks can't be read from here. Answer it in its terminal, from ⋯." : "Its terminal isn't running. Open the thread to wake it."}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // 12 between cards: more than the gaps inside one, so each reads as one.
  slot: { marginHorizontal: 16, marginBottom: 12 },
  under: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, borderRadius: R.card, paddingTop: 22 },
  underLeft: { backgroundColor: C.raised, alignItems: "flex-end", paddingRight: 22 },
  underRight: { backgroundColor: C.accent, alignItems: "flex-start", paddingLeft: 22 },
  underText: { color: C.muted, fontSize: T.label, fontWeight: "700" },
  card: { backgroundColor: C.panel, borderRadius: R.card, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line, overflow: "hidden" },
  head: { flexDirection: "row", alignItems: "flex-start" },
  headMain: { flex: 1, paddingLeft: 14, paddingTop: 12, paddingBottom: 8, minHeight: 40, justifyContent: "center" },
  whereRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { color: C.text, fontSize: T.label, lineHeight: LH.label, fontWeight: "600", flexShrink: 1 },
  machine: {
    color: C.muted,
    fontSize: T.tiny,
    fontWeight: "600",
    backgroundColor: C.raised,
    borderRadius: 6,
    overflow: "hidden",
    paddingHorizontal: 6,
    paddingVertical: 1,
    maxWidth: 90,
    flexShrink: 0,
  },
  age: { color: C.faint, fontSize: T.note, marginLeft: "auto", paddingLeft: 4, fontVariant: ["tabular-nums"] },
  more: { paddingRight: 8, paddingTop: 5 },
  body: { paddingHorizontal: 14, paddingBottom: 12, gap: 8 },
  said: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  // The panel draws its own band; inside a card it sits flush.
  panel: { marginHorizontal: -14, marginBottom: -12 },
});
