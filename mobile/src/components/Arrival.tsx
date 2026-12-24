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
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Dimensions, Easing, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { arrivalMotion, pillTime, type Arrival } from "@shared/nebula/arrival";
import { MORPH_MS, SEEN_DELAY_MS, SPRING, SWEEP_MS, WIDEN_MS, WORD_STEP_MS } from "@shared/nebula/motion";
import { native, useReduceMotion } from "@/lib/motion";
import { useAwake } from "@/nebula/asleep";
import { onceShown, springConfig, wordTimes } from "@/lib/glide";
import { hslHex } from "@/lib/bubbles";
import { C, MONO, T } from "@/theme";

/** The shared timings, as the phone uses them: a fade (in or out), Seen's
 *  wait after the send, the step between the pill's words, the waiting
 *  bubble widening and the reply's sweep, and the step between chips. */
export const ARRIVE = { fade: MORPH_MS, seenDelay: SEEN_DELAY_MS, wordStep: WORD_STEP_MS, widen: WIDEN_MS, sweep: SWEEP_MS, chipStep: 60 } as const;
const EASE = Easing.bezier(0.2, 0, 0, 1);
/** The pill's height, the room at its ends, and its words' left (past the dot). */
const PILL_HEIGHT = 30;
const PILL_PAD = 14;
const PILL_LEFT = PILL_PAD + 6;
const PILL_END = PILL_HEIGHT / 2;
/** Longer than any pill. */
const OUTLINE_LONG = 1400;
/** The room between the pill's dot and its first word. */
const WORDS_LEFT = 8;
/** The screen's width the pill's words never take: its own edges, or the
 *  waiting bubble's too. */
const PILL_ROOM = 150;
const BESIDE_ROOM = 120;
/** How far the words go as the dots come in to their left: from after the
 *  pill's dot to past the bubble, and down to its middle. */
const BESIDE_X = 50;
const BESIDE_Y = 7;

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
function Words({ text, out, rise, still, after, tail, onSize, onGone }: { text: string; out: boolean; rise: number; still: boolean; /** The ones before are gone, or nearly (ms). */ after: number; tail: ReactNode; onSize(whole: number): void; onGone(): void }) {
  const words = text.split(" ").filter(Boolean);
  const times = wordTimes(words.length, still);
  const ends = useRef<number[]>([]);
  const whole = useRef(0);
  const report = () => {
    if (ends.current.filter((x) => x !== undefined).length < words.length) return;
    const all = tail ? whole.current : ends.current[words.length - 1];
    if (all) onSize(all);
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
          delay={after + times[i]}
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
 *  new ones build in, the capsule springing to fit them all (`tail`, the
 *  time, is in once they are). Only the capsule's outline
 *  moves: its left end stays, and the rest of it, drawn once at a fixed
 *  length, slides out from behind that end, so nothing is laid out as it goes. */
function PillWords({ text, tail, room, bare }: { text: string; tail: ReactNode; room: number; /** No capsule round it: nothing to fit, so its room is simply there. */ bare?: boolean }) {
  const still = useReduceMotion();
  const { wordRise } = arrivalMoves(still);
  const [groups, setGroups] = useState([{ text, k: 0, out: false }]);
  const last = groups[groups.length - 1];
  const lastK = useRef(last.k);
  lastK.current = last.k;
  // A new label: the one showing leaves (any older one still leaving goes at once).
  if (last.text !== text) setGroups([{ ...last, out: true }, { text, k: last.k + 1, out: false }]);
  const width = useRef(new Animated.Value(0)).current;
  const fitted = useRef(false);
  // The room its words take, all of them in.
  const [wide, setWide] = useState(0);
  const fits = useRef(0);
  // The capsule goes as the dots come, with the words it was round.
  const edge = useRef(new Animated.Value(bare ? 0 : 1)).current;
  const [edged, setEdged] = useState(!bare);
  useEffect(() => {
    if (!bare) return edge.setValue(1), setEdged(true);
    Animated.timing(edge, { toValue: 0, duration: ARRIVE.fade, easing: EASE, useNativeDriver: native }).start(({ finished }) => finished && setEdged(false));
  }, [bare, edge]);
  const fit = (k: number, whole: number) => {
    if (k !== lastK.current) return;
    const most = Dimensions.get("window").width - room;
    const to = Math.min(most, WORDS_LEFT + whole);
    fits.current = to;
    // Not narrower while the ones before are still going.
    setWide((w) => (groups.length > 1 ? Math.max(w, to) : to));
    // The first is there whole as the pill fades in; after that it springs.
    const first = !fitted.current;
    fitted.current = true;
    if (still || bare || first) return width.setValue(to);
    // Ahead of its words, so none of them is ever outside it.
    Animated.spring(width, { toValue: to, ...springConfig(SPRING.omega), useNativeDriver: native }).start();
  };
  return (
    <View style={styles.fit}>
      {!bare || edged ? (
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: edge }, bare && { top: BESIDE_Y }]} pointerEvents="none">
          <Outline width={width} />
        </Animated.View>
      ) : null}
      <View style={[styles.clip, { width: wide }]}>
      {groups.map((g) => (
        <Words
          key={g.k}
          text={g.text}
          out={g.out}
          rise={wordRise}
          still={still}
          after={g.k > 0 && !still ? ARRIVE.fade / 2 : 0}
          tail={g.out ? null : tail}
          onSize={(whole) => fit(g.k, whole)}
          onGone={() => (setGroups((was) => was.filter((x) => x.k !== g.k)), setWide(fits.current))}
        />
      ))}
      </View>
    </View>
  );
}

/** The capsule round the dot and the words, `width` of them: its left end in
 *  its place, and the rest of a long one slid along to end where they do. */
function Outline({ width }: { width: Animated.Value }) {
  const from = PILL_LEFT + PILL_PAD - PILL_END - OUTLINE_LONG;
  return (
    <View style={styles.outline} pointerEvents="none">
      <View style={styles.outlineEnd}>
        <View style={styles.outlineBox} />
      </View>
      <View style={styles.outlineRest}>
        <Animated.View style={[styles.outlineBox, { transform: [{ translateX: width.interpolate({ inputRange: [0, 1], outputRange: [from, from + 1] }) }] }]} />
      </View>
    </View>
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
  // The bubble of dots comes in where the words were: they slide over from there.
  const still = useReduceMotion();
  // Leaving, it stays as it was: only what's shown moves.
  const [over, setOver] = useState({ beside: !!beside, slides: false });
  if (show && over.beside !== !!beside) setOver({ beside: !!beside, slides: !!beside && !still });
  const { slides } = over;
  // Held back in plain style, on screen with the dots' own room, and slid on
  // from there (as Glide.tsx's rows are).
  const x = useRef(new Animated.Value(0)).current;
  useLayoutEffect(() => {
    if (slides) onceShown(() => Animated.spring(x, { toValue: 1, ...springConfig(SPRING.omega), useNativeDriver: native }).start());
    else x.setValue(0);
  }, [x, slides]);
  const slide = still ? null : { transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [0, BESIDE_X] }) }, { translateY: x.interpolate({ inputRange: [0, 1], outputRange: [0, BESIDE_Y] }) }] };
  const now = useTicking(show);
  if (gone && !show) return null;
  const p = kept.current;
  const time = pillTime({ since: p.since }, now);
  return (
    <View style={[show ? styles.slot : [styles.leavingSlot, p.beside && styles.leavingBeside], slides && styles.heldBack]} pointerEvents={show ? "auto" : "none"}>
      <Animated.View style={[styles.row, { opacity: o }, slide]}>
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
  heldBack: { transform: [{ translateX: -BESIDE_X }, { translateY: -BESIDE_Y }] },
  row: { alignSelf: "flex-start", maxWidth: "100%", gap: 6 },
  pill: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", height: PILL_HEIGHT, paddingHorizontal: PILL_PAD, maxWidth: "100%" },
  besidePill: { height: 44, paddingHorizontal: 0 },
  besidePrinted: { paddingLeft: WORDS_LEFT, marginTop: -10 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  outline: { ...StyleSheet.absoluteFill, left: -PILL_LEFT },
  outlineEnd: { position: "absolute", left: 0, top: 0, bottom: 0, width: PILL_END, overflow: "hidden" },
  outlineRest: { position: "absolute", left: PILL_END, top: 0, bottom: 0, width: OUTLINE_LONG, overflow: "hidden" },
  outlineBox: { width: OUTLINE_LONG, height: PILL_HEIGHT, borderRadius: PILL_END, borderWidth: 1, borderColor: C.line },
  fit: { alignSelf: "stretch" },
  // The words lay out at their own width, cut off where there's no room.
  clip: { flex: 1, overflow: "hidden" },
  words: { position: "absolute", left: WORDS_LEFT, top: 0, bottom: 0, width: 1000, flexDirection: "row", alignItems: "center", gap: 4 },
  word: { color: C.muted, fontSize: T.note, flexShrink: 0 },
  time: { color: C.faint, fontSize: T.note, fontVariant: ["tabular-nums"], marginLeft: 2 },
  printed: { color: C.faint, fontFamily: MONO, fontSize: T.caption, lineHeight: 17, paddingLeft: 14 },
});
