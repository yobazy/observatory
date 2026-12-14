// How a reply arrives in a thread on the phone (S106), as the desktop's Read
// view draws it (S102, ReaderArrival.tsx and arrival.css): "Seen" under your
// message, a pill whose word changes in place where the reply will appear,
// then the reply landing whole, rising a little as it fades in, its chips
// following one after another. Calm and short: 180 to 220 ms on an ease-out,
// transforms and opacity only (the native driver), and under Reduce Motion
// plain fades with no movement and no pulse (arrivalMotion, shared).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { arrivalMotion, pillTime, type Arrival } from "@shared/nebula/arrival";
import { native, useReduceMotion } from "@/lib/motion";
import { hslHex } from "@/lib/bubbles";
import { C, MONO, T } from "@/theme";

/** The desktop's timings: the reply's landing, the pill word's change, and
 *  the step between one chip and the next. */
export const ARRIVE = { land: 220, word: 180, chipStep: 60 } as const;
const EASE = Easing.bezier(0.2, 0, 0, 1);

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
    Animated.timing(t, { toValue: 1, duration: ARRIVE.land, delay, easing: EASE, useNativeDriver: native }).start();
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
    if (coming) Animated.timing(t, { toValue: 1, duration: ARRIVE.word, delay, easing: Easing.out(Easing.quad), useNativeDriver: native }).start();
  }, []);
  return <Animated.View style={{ opacity: t }}>{children}</Animated.View>;
}

/** "Seen", small and muted under your message, from the moment the thread
 *  takes it until its reply lands. */
export function Seen() {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(t, { toValue: 1, duration: ARRIVE.word, easing: Easing.out(Easing.quad), useNativeDriver: native }).start();
  }, []);
  return (
    <Animated.Text style={[styles.seen, { opacity: t }]} accessibilityLiveRegion="polite">
      Seen
    </Animated.Text>
  );
}

/** One of the pill's words: rising in as it comes, or rising out as it goes. */
function Word({ text, out, rise, onGone }: { text: string; out: boolean; rise: number; onGone(): void }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(t, { toValue: 1, duration: ARRIVE.word, easing: EASE, useNativeDriver: native }).start();
  }, []);
  useEffect(() => {
    if (!out) return;
    t.setValue(0);
    Animated.timing(t, { toValue: 1, duration: ARRIVE.word, easing: EASE, useNativeDriver: native }).start(({ finished }) => finished && onGone());
  }, [out]);
  const opacity = out ? t.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) : t;
  const move = rise ? { transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: out ? [0, -rise] : [rise, 0] }) }] } : null;
  return (
    <Animated.Text
      style={[styles.word, out && styles.leaving, { opacity }, move]}
      numberOfLines={1}
      accessibilityElementsHidden={out}
      importantForAccessibility={out ? "no-hide-descendants" : "auto"}
    >
      {text}
    </Animated.Text>
  );
}

/** The pill's word, which changes in place: the old one rises out where the
 *  new one rises in. */
function PillWord({ text }: { text: string }) {
  const still = useReduceMotion();
  const { wordRise } = arrivalMoves(still);
  const [words, setWords] = useState([{ text, k: 0, out: false }]);
  const last = words[words.length - 1];
  // A new word: the one showing leaves (any older one still leaving goes at once).
  if (last.text !== text) setWords([{ ...last, out: true }, { text, k: last.k + 1, out: false }]);
  return (
    <View style={styles.words}>
      {words.map((w) => (
        <Word key={w.k} text={w.text} out={w.out} rise={wordRise} onGone={() => setWords((was) => was.filter((x) => x.k !== w.k))} />
      ))}
    </View>
  );
}

/** The dot in the project's colour, breathing slowly while it works (not
 *  under Reduce Motion). */
function Dot({ hue }: { hue: number | null }) {
  const still = useReduceMotion();
  const { pulse } = arrivalMoves(still);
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
 *  reply coming in doesn't jump. */
export function ArrivalPill({ show, word, since, hue, printed, onPress }: { show: boolean; word: string; since: number | null; hue: number | null; printed?: string | null; onPress?(): void }) {
  const kept = useRef({ word, since, printed });
  if (show) kept.current = { word, since, printed };
  const o = useRef(new Animated.Value(show ? 1 : 0)).current;
  const [gone, setGone] = useState(!show);
  useEffect(() => {
    if (show) {
      setGone(false);
      Animated.timing(o, { toValue: 1, duration: ARRIVE.land, easing: EASE, useNativeDriver: native }).start();
      return;
    }
    Animated.timing(o, { toValue: 0, duration: ARRIVE.word, easing: Easing.out(Easing.quad), useNativeDriver: native }).start(({ finished }) => finished && setGone(true));
  }, [show]);
  const now = useTicking(show);
  if (gone && !show) return null;
  const p = kept.current;
  const time = pillTime({ since: p.since }, now);
  return (
    <View style={show ? styles.slot : styles.leavingSlot} pointerEvents={show ? "auto" : "none"}>
      <Animated.View style={[styles.row, { opacity: o }]}>
        <Pressable
          onPress={onPress}
          style={styles.pill}
          accessibilityRole="button"
          accessibilityLabel={`${p.word}${time ? `, ${time}` : ""}. Open the terminal`}
          accessibilityLiveRegion="polite"
          testID="arrival-pill"
        >
          <Dot hue={hue} />
          <PillWord text={p.word} />
          {time ? <Text style={styles.time}>· {time}</Text> : null}
        </Pressable>
        {p.printed ? (
          <Text style={styles.printed} numberOfLines={1}>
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
  seen: { alignSelf: "flex-end", color: C.faint, fontSize: T.caption, fontWeight: "500", marginTop: -4 },
  slot: { paddingTop: 14 },
  // Leaving: no room of its own, it fades where it stood as the reply comes in.
  leavingSlot: { position: "absolute", top: 0, left: 0, right: 0, paddingTop: 14 },
  row: { alignSelf: "flex-start", maxWidth: "100%", gap: 6 },
  pill: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 8, height: 30, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1, borderColor: C.line, maxWidth: "100%" },
  dot: { width: 6, height: 6, borderRadius: 3 },
  words: { flexShrink: 1, overflow: "hidden" },
  word: { color: C.muted, fontSize: T.note },
  leaving: { position: "absolute", left: 0, top: 0 },
  time: { color: C.faint, fontSize: T.note, fontVariant: ["tabular-nums"] },
  printed: { color: C.faint, fontFamily: MONO, fontSize: T.caption, lineHeight: 17, paddingLeft: 14 },
});
