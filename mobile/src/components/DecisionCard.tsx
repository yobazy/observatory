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
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { Decision } from "@/nebula/decisions";
import { relativeTime } from "@shared/nebula/age";
import { since } from "@shared/nebula/waiting";
import { tapsOf, useTaps } from "@/nebula/cardPicks";
import { useLater } from "@/nebula/laterSend";
import { useOutbox } from "@/nebula/outbox";
import { onLeave, swipeSend } from "@/nebula/decisionSend";
import { SWIPE, swipeAct, swipeSide, type Side } from "@/nebula/decisionView";
import { readAsk, screenEvery, WAITING_EVERY_MS } from "@/nebula/terminalAsk";
import { useScreen } from "@/nebula/useScreen";
import { threadHref } from "@/nebula/routes";
import { track } from "@/metrics/track";
import { AskPanel } from "./AskPanel";
import { DecisionReply } from "./DecisionReply";
import { Skeleton } from "./Motion";
import { MoreButton } from "./MoreButton";
import { ProjectMark, type MarkPlace } from "./ProjectMark";
import { sameProps } from "@/lib/same";
import { haptic } from "@/lib/haptics";
import { DUR, SPRING, releaseVelocity } from "@/lib/joy";
import { native, useAt, stillNow, useReduceMotion } from "@/lib/motion";
import { C, LH, R, T } from "@/theme";

export const DecisionCard = memo(function DecisionCard({
  d,
  now,
  machine,
  project,
  places,
  onMore,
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
  const x = useRef(new Animated.Value(0)).current;
  const out = useRef(new Animated.Value(0)).current;
  const going = useRef(false);
  const [open, setOpen] = useState(false);

  /** Up and out (answered) or off to the left (put away), then gone. A
   *  swipe hands over its finger's speed (`vx`, points per ms). */
  const leave = (how: "answered" | "away", vx = 0) => {
    if (going.current) return;
    going.current = true;
    const done = () => (how === "answered" ? onAnswered(d) : onPutAway(d));
    if (still) return done();
    const run =
      how === "answered"
        ? Animated.timing(out, { toValue: 1, duration: DUR.base, easing: Easing.in(Easing.quad), useNativeDriver: native })
        : Animated.spring(x, {
            toValue: -480,
            velocity: releaseVelocity(vx),
            ...SPRING.gesture,
            overshootClamping: true,
            restDisplacementThreshold: 24,
            // Off the screen is gone: the rest close up at once.
            restSpeedThreshold: 1000,
            useNativeDriver: native,
          });
    run.start(() => done());
  };
  // The swipe, made once, reaches this render's.
  const leaving = useRef(leave);
  leaving.current = leave;
  useEffect(() => onLeave(d.id, () => leaving.current("answered")), [d.id]);

  // What a right swipe sends now, read at the moment it's let go.
  const right = () => {
    const t = tapsOf(d.key);
    return swipeSend(d, t?.n === d.w.n ? t.picks : {});
  };
  const rightRef = useRef(right);
  rightRef.current = right;
  const [rightLabel, setRightLabel] = useState<string | null>(null);
  /** When a swipe last let go: the tap that ends it isn't one. */
  const swiped = useRef(0);

  const at = useAt(x, 0);
  const swipe = useMemo(() => {
    /** What letting go would do; the buzz says it as it changes. */
    let side: Side | null = null;
    // Where the card was when it was caught, and how far the finger had gone
    // by then: it moves from there.
    let from = 0;
    let slack = 0;
    let gone = 0;
    const back = (vx: number) => {
      if (stillNow()) x.setValue(0);
      else Animated.spring(x, { toValue: 0, velocity: releaseVelocity(vx), ...SPRING.gesture, useNativeDriver: native }).start();
    };
    const place = () => from + gone;
    const move = () => {
      const canRight = !!rightRef.current();
      const to = place();
      // Right only when there's an answer to send: else it gives a little and comes back.
      x.setValue(to < 0 || canRight ? to : Math.min(to * 0.15, 18));
      const next = swipeSide(side, to, canRight);
      if (next && next !== side) haptic.press();
      side = next;
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => !going.current && Math.abs(g.dx) > 14 && Math.abs(g.dx) > Math.abs(g.dy) * 1.6,
      // Its own from here on: the list doesn't take it half way.
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (_, g) => {
        side = null;
        x.stopAnimation();
        from = at();
        gone = 0;
        slack = g.dx;
        setRightLabel(rightRef.current()?.label ?? null);
      },
      onPanResponderMove: (_, g) => {
        gone = g.dx - slack;
        move();
      },
      onPanResponderRelease: (_, g) => {
        swiped.current = Date.now();
        const send = rightRef.current();
        const act = swipeAct(side, place(), g.vx, !!send);
        if (act === "left") {
          haptic.tap();
          track("action", "decisions.swipe", { kind: "left" }, d.hostId);
          leaving.current("away", g.vx);
          return;
        }
        if (act === "right" && send) {
          track("action", "decisions.swipe", { kind: "right" }, d.hostId);
          send.go();
        }
        // Back to its place, from the finger's speed; at once under Reduce Motion.
        back(g.vx);
      },
      onPanResponderTerminate: () => back(0),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { agent } = d;
  const where = [work.review ? `${work.name}, its review` : work.name, d.project?.name, machine ? `on ${machine}` : null].filter(Boolean).join(", ");
  const age = relativeTime(since(d.w), now);
  // VoiceOver can't swipe: the same two as actions on the card's head.
  const sendAct = swipeSend(d, taps?.n === d.w.n ? taps.picks : {});
  const actions = [...(sendAct ? [{ name: "send", label: sendAct.label.replace("★ ", "its picks: ").replace(/ · /g, ", ") }] : []), { name: "putAway", label: "Put away" }];
  const lift = out.interpolate({ inputRange: [0, 1], outputRange: [0, -18] });
  const fade = out.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const showLeft = x.interpolate({ inputRange: [-SWIPE, -20, 0], outputRange: [1, 0, 0], extrapolate: "clamp" });
  const showRight = x.interpolate({ inputRange: [0, 20, SWIPE], outputRange: [0, 0, 1], extrapolate: "clamp" });
  return (
    <View style={styles.slot}>
      <Animated.View style={[styles.under, styles.underLeft, { opacity: showLeft }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Text style={styles.underText}>Put away</Text>
      </Animated.View>
      {rightLabel ? (
        <Animated.View style={[styles.under, styles.underRight, { opacity: showRight }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={[styles.underText, { color: C.accentInk }]}>{rightLabel}</Text>
        </Animated.View>
      ) : null}
      <Animated.View {...swipe.panHandlers} style={[styles.card, { opacity: fade, transform: [{ translateX: x }, { translateY: lift }] }]}>
        <View style={styles.head}>
          <Pressable
            style={({ pressed }) => [styles.headMain, pressed && { opacity: 0.6 }]}
            onPress={() => {
              if (Date.now() - swiped.current < 400) return;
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
        {d.w.prompt ? <PromptBody d={d} onAnswered={() => leave("answered")} /> : <DecisionReply d={d} open={open} onOpen={setOpen} onAnswered={() => leave("answered")} />}
      </Animated.View>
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
  under: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, borderRadius: R.card, justifyContent: "center" },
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
