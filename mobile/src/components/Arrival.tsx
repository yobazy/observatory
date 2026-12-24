// How a reply arrives in a thread on the phone (S106), as the desktop's Read
// view draws it (S102, ReaderArrival.tsx and arrival.css): "Seen" under your
// message, a pill whose word changes in place where the reply will appear,
// then the reply landing, its chips following one after another. S111 moves
// it as Duet does, on the shared numbers (@shared/nebula/motion): Seen comes
// SEEN_DELAY_MS after the send and fades out when the next message goes, and
// the pill builds itself: a bare dot first, then its words one at a time,
// WORD_STEP_MS apart, its capsule's width springing to fit each. Transforms
// and opacity on the native driver, widths on the JS one; under Reduce
// Motion plain fades with no movement and no pulse (arrivalMotion, shared).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Dimensions, Easing, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { arrivalMotion, pillTime, type Arrival } from "@shared/nebula/arrival";
import { MORPH_MS, SEEN_DELAY_MS, SPRING, SWEEP_MS, WIDEN_MS, WORD_STEP_MS } from "@shared/nebula/motion";
import { native, useReduceMotion } from "@/lib/motion";
import { useAwake } from "@/nebula/asleep";
import { pillWidth, springConfig, wordTimes } from "@/lib/glide";
import { hslHex } from "@/lib/bubbles";
import { C, MONO, T } from "@/theme";

/** The shared timings, as the phone uses them: a fade (in or out), Seen's
 *  wait after the send, the step between the pill's words, the waiting
 *  bubble widening and the reply's sweep, and the step between chips. */
export const ARRIVE = { fade: MORPH_MS, seenDelay: SEEN_DELAY_MS, wordStep: WORD_STEP_MS, widen: WIDEN_MS, sweep: SWEEP_MS, chipStep: 60 } as const;
const EASE = Easing.bezier(0.2, 0, 0, 1);
/** The room between the pill's dot and its first word. */
const WORDS_LEFT = 8;
/** The screen's width the pill's words never take: its own edges, or the
 *  waiting bubble's too. */
const PILL_ROOM = 150;
const BESIDE_ROOM = 120;

/** How far things travel, and whether the dot pulses, read from the shared
 *  arrivalMotion so the phone moves as the desktop does. */
export function arrivalMoves(still: boolean): { rise: number; wordRise: number; pulse: boolean } {
  const m = arrivalMotion(still);
  return { rise: parseFloat(m["--land-rise"]), wordRise: parseFloat(m["--word-rise"]), pulse: m["--pill-pulse"] !== "none" };
}

/** Comes in rising `rise` px as it fades in, after `delay` ms, when `on` at
 *  first draw; else simply there. Under Reduce Motion a plain fade. */
export function Land({ on, delay = 0, children, style }: { on: boolean; delay?: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const still = useReduceMotion();
  const { rise } = arrivalMoves(still);
  const coming = useRef(on).current;
  const t = useRef(new Animated.Value(coming ? 0 : 1)).current;
  useEffect(() => {
    if (!coming) return;
    Animated.timing(t, { toValue: 1, duration: ARRIVE.fade, delay, easing: EASE, useNativeDriver: native }).start();
  }, []);
  const move = coming && rise ? { transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [rise, 0] }) }] } : null;
  return <Animated.View style={[style, { opacity: t }, move]}>{children}</Animated.View>;
}

/** Fades in where it's drawn, after `delay` ms, when `on` at first draw (a
 *  button swapped for another: keyed, it's drawn anew). */
export function Fade({ on, delay = 0, children }: { on: boolean; delay?: number; children: ReactNode }) {
  const coming = useRef(on).current;
  const t = useRef(new Animated.Value(coming ? 0 : 1)).current;
  useEffect(() => {
    if (coming) Animated.timing(t, { toValue: 1, duration: ARRIVE.fade, delay, easing: Easing.out(Easing.quad), useNativeDriver: native }).start();
  }, []);
  return <Animated.View style={{ opacity: t }}>{children}</Animated.View>;
}

/** "Seen", small and muted under your message, from the moment the thread
 *  takes it until its reply lands. `leaving`: the next message went, so it
 *  fades out where it stood, taking no room. */
export function Seen({ leaving }: { leaving?: boolean }) {
  const t = useRef(new Animated.Value(leaving ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(t, { toValue: leaving ? 0 : 1, duration: ARRIVE.fade, easing: Easing.out(Easing.quad), useNativeDriver: native }).start();
  }, [leaving]);
  return (
    <Animated.Text style={[styles.seen, leaving && styles.seenLeaving, { opacity: t }]} accessibilityLiveRegion="polite" accessibilityElementsHidden={leaving}>
      Seen
    </Animated.Text>
  );
}

/** When Seen may show for an arrival: SEEN_DELAY_MS after its message went,
 *  re-rendering then. */
export function useSeenAfter(seen: boolean, since: number | null): boolean {
  const at = since === null ? 0 : since + ARRIVE.seenDelay;
  const [, tick] = useState(0);
  const wait = seen ? at - Date.now() : 0;
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => tick((n) => n + 1), wait);
    return () => clearTimeout(timer);
  }, [seen, at]);
  return seen && wait <= 0;
}

/** One of the pill's words, fading (and rising) in `delay` ms after its
 *  label came, its right edge reported for the capsule's width. */
function Word({ text, delay, rise, onEnd }: { text: string; delay: number; rise: number; onEnd(x: number): void }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(t, { toValue: 1, duration: ARRIVE.fade, delay, easing: EASE, useNativeDriver: native }).start();
  }, []);
  const move = rise ? { transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [rise, 0] }) }] } : null;
  return (
    <Animated.Text style={[styles.word, { opacity: t }, move]} numberOfLines={1} onLayout={(e) => onEnd(e.nativeEvent.layout.x + e.nativeEvent.layout.width)}>
      {text}
    </Animated.Text>
  );
}

/** One label's words, built one at a time; once the next label comes it
 *  fades (and rises) out where it stood. */
function Words({ text, out, rise, still, tail, onSize, onGone }: { text: string; out: boolean; rise: number; still: boolean; tail: ReactNode; onSize(ends: number[], whole: number): void; onGone(): void }) {
  const words = text.split(" ").filter(Boolean);
  const times = wordTimes(words.length, still);
  const ends = useRef<number[]>([]);
  const whole = useRef(0);
  const report = () => {
    if (ends.current.filter((x) => x !== undefined).length < words.length) return;
    const all = tail ? whole.current : ends.current[words.length - 1];
    if (all) onSize([...ends.current], all);
  };
  const o = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!out) return;
    Animated.timing(o, { toValue: 0, duration: ARRIVE.fade, easing: EASE, useNativeDriver: native }).start(({ finished }) => finished && onGone());
  }, [out]);
  const lift = out && rise ? { transform: [{ translateY: o.interpolate({ inputRange: [0, 1], outputRange: [-rise, 0] }) }] } : null;
  return (
    <Animated.View
      style={[styles.words, { opacity: o }, lift]}
      testID={out ? undefined : "pill-words"}
      accessibilityElementsHidden={out}
      importantForAccessibility={out ? "no-hide-descendants" : "auto"}
    >
      {words.map((w, i) => (
        <Word
          key={i}
          text={w}
          delay={times[i]}
          rise={rise}
          onEnd={(x) => {
            ends.current[i] = x;
            report();
          }}
        />
      ))}
      {tail ? (
        <View
          onLayout={(e) => {
            whole.current = e.nativeEvent.layout.x + e.nativeEvent.layout.width;
            report();
          }}
        >
          {tail}
        </View>
      ) : null}
    </Animated.View>
  );
}

/** The pill's words, which change in place: the old ones fade out where the
 *  new ones build in, the capsule's width springing to fit each word as it
 *  comes (`tail`, the time, is in once they all are). */
function PillWords({ text, tail, room, bare }: { text: string; tail: ReactNode; room: number; /** No capsule round it: nothing to fit, so its room is simply there. */ bare?: boolean }) {
  const still = useReduceMotion();
  const { wordRise } = arrivalMoves(still);
  const [groups, setGroups] = useState([{ text, k: 0, out: false, at: Date.now() }]);
  const last = groups[groups.length - 1];
  const lastK = useRef(last.k);
  lastK.current = last.k;
  // A new label: the one showing leaves (any older one still leaving goes at once).
  if (last.text !== text) setGroups([{ ...last, out: true }, { text, k: last.k + 1, out: false, at: Date.now() }]);
  const width = useRef(new Animated.Value(0)).current;
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const fit = (k: number, at: number, ends: number[], whole: number) => {
    if (k !== lastK.current) return;
    timers.current.forEach(clearTimeout);
    const most = Dimensions.get("window").width - room;
    const to = (shown: number) => Math.min(most, pillWidth(ends, shown, whole, WORDS_LEFT, 0));
    if (still || bare) return width.setValue(to(ends.length));
    const spring = (shown: number) => Animated.spring(width, { toValue: to(shown), ...springConfig(SPRING.omega), useNativeDriver: false }).start();
    const since = Date.now() - at;
    wordTimes(ends.length, still).forEach((t, i) => {
      const wait = t - since;
      if (wait <= 0) spring(i + 1);
      else timers.current.push(setTimeout(() => spring(i + 1), wait));
    });
  };
  return (
    <Animated.View style={[styles.clip, { width }]}>
      {groups.map((g) => (
        <Words
          key={g.k}
          text={g.text}
          out={g.out}
          rise={wordRise}
          still={still}
          tail={g.out ? null : tail}
          onSize={(ends, whole) => fit(g.k, g.at, ends, whole)}
          onGone={() => setGroups((was) => was.filter((x) => x.k !== g.k))}
        />
      ))}
    </Animated.View>
  );
}

/** The dot in the project's colour, breathing slowly while it works (not
 *  under Reduce Motion). */
function Dot({ hue }: { hue: number | null }) {
  const still = useReduceMotion();
  const awake = useAwake();
  const pulse = arrivalMoves(still).pulse && awake;
  const t = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!pulse) return t.setValue(1);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(t, { toValue: 0, duration: 800, easing: Easing.inOut(Easing.sin), useNativeDriver: native }),
        Animated.timing(t, { toValue: 1, duration: 800, easing: Easing.inOut(Easing.sin), useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, t]);
  const look = pulse ? { opacity: t.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }), transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }] } : null;
  return <Animated.View style={[styles.dot, { backgroundColor: hslHex(hue ?? 200, 0.6, 0.58) }, look]} />;
}

/** What the pill says: the arrival's word, else what it's doing. */
export function pillWord(arrival: Arrival, doing: string): string {
  return arrival.pill ? arrival.label : doing;
}

/** The pill where the reply will appear: an outlined capsule, the dot in the
 *  project's colour, the phase's word and, past 10 s, the time. A tap opens
 *  the terminal; the last line it printed sits faint under it. While `show`
 *  it's there; once not, it fades where it stood, taking no room, so the
 *  reply coming in doesn't jump. `beside`: the waiting bubble's to its left
 *  and its dots already say it works, so it's the words alone, no capsule. */
export function ArrivalPill({ show, word, since, hue, printed, beside, onPress }: { show: boolean; word: string; since: number | null; hue: number | null; printed?: string | null; beside?: boolean; onPress?(): void }) {
  const kept = useRef({ word, since, printed, beside });
  if (show) kept.current = { word, since, printed, beside };
  const o = useRef(new Animated.Value(show ? 1 : 0)).current;
  const [gone, setGone] = useState(!show);
  useEffect(() => {
    if (show) {
      setGone(false);
      Animated.timing(o, { toValue: 1, duration: ARRIVE.fade, easing: EASE, useNativeDriver: native }).start();
      return;
    }
    Animated.timing(o, { toValue: 0, duration: ARRIVE.fade, easing: Easing.out(Easing.quad), useNativeDriver: native }).start(({ finished }) => finished && setGone(true));
  }, [show]);
  const now = useTicking(show);
  if (gone && !show) return null;
  const p = kept.current;
  const time = pillTime({ since: p.since }, now);
  return (
    <View style={show ? styles.slot : [styles.leavingSlot, p.beside && styles.leavingBeside]} pointerEvents={show ? "auto" : "none"}>
      <Animated.View style={[styles.row, { opacity: o }]}>
        <Pressable
          onPress={onPress}
          style={[styles.pill, p.beside && styles.besidePill]}
          hitSlop={p.beside ? 8 : undefined}
          accessibilityRole="button"
          accessibilityLabel={`${p.word}${time ? `, ${time}` : ""}. Open the terminal`}
          accessibilityLiveRegion="polite"
          testID="arrival-pill"
        >
          {p.beside ? null : <Dot hue={hue} />}
          <PillWords text={p.word} bare={p.beside} room={p.beside ? BESIDE_ROOM : PILL_ROOM} tail={time ? <Text style={styles.time}>· {time}</Text> : null} />
        </Pressable>
        {p.printed ? (
          <Text style={[styles.printed, p.beside && styles.besidePrinted]} numberOfLines={1}>
            {p.printed}
          </Text>
        ) : null}
      </Animated.View>
    </View>
  );
}

/** The time now, each second while `on`. */
function useTicking(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

const styles = StyleSheet.create({
  seen: { alignSelf: "flex-end", color: C.faint, fontSize: T.caption, fontWeight: "500", marginTop: 6 },
  seenLeaving: { position: "absolute", right: 0, bottom: -17 },
  slot: { flex: 1, paddingTop: 14 },
  // Leaving: no room of its own, it fades where it stood as the reply comes in.
  leavingSlot: { position: "absolute", top: 0, left: 0, right: 0, paddingTop: 14 },
  // Where it stood, to the right of the dots it was beside.
  leavingBeside: { left: 70 },
  row: { alignSelf: "flex-start", maxWidth: "100%", gap: 6 },
  pill: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", height: 30, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1, borderColor: C.line, maxWidth: "100%" },
  besidePill: { height: 44, paddingHorizontal: 0, borderWidth: 0 },
  besidePrinted: { paddingLeft: WORDS_LEFT, marginTop: -10 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  // The words lay out at their own width inside a clip the capsule's width springs to.
  clip: { alignSelf: "stretch", overflow: "hidden" },
  words: { position: "absolute", left: WORDS_LEFT, top: 0, bottom: 0, width: 1000, flexDirection: "row", alignItems: "center", gap: 4 },
  word: { color: C.muted, fontSize: T.note, flexShrink: 0 },
  time: { color: C.faint, fontSize: T.note, fontVariant: ["tabular-nums"], marginLeft: 2 },
  printed: { color: C.faint, fontFamily: MONO, fontSize: T.caption, lineHeight: 17, paddingLeft: 14 },
});
