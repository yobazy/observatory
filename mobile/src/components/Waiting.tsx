// The waiting bubble that becomes the reply (S111), as Duet's: while the
// thread works, "• • •" waves in a small grey bubble where its reply will
// go. When the reply comes, that bubble grows into the reply's over SWEEP_MS
// as its dots fade, with the reply's words coming in just behind, so there's
// never a second block popping in. Under Reduce Motion the dots hold still
// and the reply simply fades in.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import { springEase } from "@/lib/glide";
import { native, useReduceMotion } from "@/lib/motion";
import { ARRIVE, Land } from "./Arrival";
import { BUBBLE_RADIUS } from "./Bubble";
import { C } from "@/theme";

export interface Size {
  width: number;
  height: number;
}

/** The waiting bubble's size before it's been measured. */
export const DOTS_SIZE: Size = { width: 68, height: 44 };

/** The dots' wave: each rises and falls in turn, once every 1.2 s. */
const WAVE = { cycle: 1_200, step: 150, half: 300, lift: 3 };

function WaveDot({ i, still }: { i: number; still: boolean }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return t.setValue(0);
    const ease = Easing.inOut(Easing.sin);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(i * WAVE.step),
        Animated.timing(t, { toValue: 1, duration: WAVE.half, easing: ease, useNativeDriver: native }),
        Animated.timing(t, { toValue: 0, duration: WAVE.half, easing: ease, useNativeDriver: native }),
        Animated.delay(WAVE.cycle - 2 * WAVE.half - i * WAVE.step),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [still, i, t]);
  const look = still
    ? null
    : { opacity: t.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] }), transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [0, -WAVE.lift] }) }] };
  return <Animated.View style={[styles.dot, look]} />;
}

/** "• • •", the dots in a wave. */
function Dots() {
  const still = useReduceMotion();
  return (
    <View style={styles.dots} accessibilityLabel="Working on a reply" accessibilityRole="progressbar">
      {[0, 1, 2].map((i) => (
        <WaveDot key={i} i={i} still={still} />
      ))}
    </View>
  );
}

/** The waiting bubble where the reply will go, its size told to `onSize`
 *  so the reply can start from it. */
export function WaitingBubble({ onSize }: { onSize(s: Size): void }) {
  return (
    <Land on style={styles.waitingRow}>
      <View style={styles.waiting} testID="waiting-bubble" onLayout={(e) => onSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}>
        <Dots />
      </View>
    </Land>
  );
}

/** How small its shape starts, at least: any flatter and its corners show it. */
const FROM = 0.6;

/** A reply's bubble that grows out of the waiting bubble (`from`, its size),
 *  from its bottom left corner, where the dots were, as they fade; its words
 *  come in just behind. Laid out once, at its own size: only the shape under
 *  the words is scaled, so nothing is laid out again on the way and it all
 *  runs off the JS thread. */
export function GrowBubble({ from, children }: { from: Size; children: ReactNode }) {
  const still = useReduceMotion();
  const [done, setDone] = useState(still);
  const v = useRef({ x: new Animated.Value(FROM), y: new Animated.Value(FROM), dots: new Animated.Value(1), shape: new Animated.Value(0), words: new Animated.Value(0) }).current;
  const begun = useRef(false);
  const grow = (size: Size) => {
    if (begun.current) return;
    begun.current = true;
    v.x.setValue(Math.min(1, Math.max(FROM, from.width / size.width)));
    v.y.setValue(Math.min(1, Math.max(FROM, from.height / size.height)));
    const go = (val: Animated.Value, toValue: number, duration: number, easing: (t: number) => number, delay = 0) => Animated.timing(val, { toValue, duration, delay, easing, useNativeDriver: native });
    const spring = springEase();
    const soft = Easing.out(Easing.quad);
    Animated.parallel([
      go(v.x, 1, ARRIVE.sweep, spring),
      go(v.y, 1, ARRIVE.sweep, spring),
      go(v.shape, 1, ARRIVE.widen / 2, soft),
      go(v.dots, 0, ARRIVE.widen, soft),
      go(v.words, 1, ARRIVE.sweep, soft, ARRIVE.widen / 3),
    ]).start(({ finished }) => finished && setDone(true));
  };

  if (still) return <Land on style={styles.reply}>{<View style={[styles.shape, styles.inner]}>{children}</View>}</Land>;
  return (
    <View style={styles.reply} testID="reply-grow" onLayout={(e) => grow(e.nativeEvent.layout)}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.shape, styles.corner, done ? null : { opacity: v.shape, transform: [{ scaleX: v.x }, { scaleY: v.y }] }]} />
      <Animated.View style={[styles.inner, done ? null : { opacity: v.words }]}>{children}</Animated.View>
      {done ? null : (
        <Animated.View pointerEvents="none" style={[styles.waiting, styles.stand, { width: from.width, height: from.height, opacity: v.dots }]}>
          <Dots />
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  waitingRow: { alignSelf: "flex-start" },
  waiting: { backgroundColor: C.bubble, borderRadius: BUBBLE_RADIUS, paddingHorizontal: 18, height: DOTS_SIZE.height, minWidth: DOTS_SIZE.width, alignItems: "center", justifyContent: "center" },
  dots: { flexDirection: "row", gap: 5, alignItems: "center" },
  dot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: C.muted },
  reply: { alignSelf: "flex-start", maxWidth: "92%" },
  shape: { backgroundColor: C.bubble, borderRadius: BUBBLE_RADIUS },
  corner: { transformOrigin: "bottom left" },
  inner: { paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
  stand: { position: "absolute", left: 0, bottom: 0 },
});
