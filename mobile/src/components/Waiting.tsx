// The waiting bubble that becomes the reply (S111), as Duet's: while the
// thread works, "• • •" waves in a small grey bubble where its reply will
// go. When the reply comes, that bubble widens to the reply's size over
// WIDEN_MS as its dots fade, and the reply's text is revealed left to right
// over SWEEP_MS by a cover in the bubble's own colour moving off it, so
// there's never a second block popping in. Under Reduce Motion the dots
// hold still and the reply simply fades in.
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

type Phase = "measure" | "grow" | "done";

/** A reply's bubble that starts as the waiting bubble (`from`, its size)
 *  and widens into the reply, its text swept in. One tree throughout, so
 *  what's inside isn't drawn twice or remounted: laid out once at its own
 *  size (hidden), then shown in a shape growing from the bottom left. */
export function GrowBubble({ from, children }: { from: Size; children: ReactNode }) {
  const still = useReduceMotion();
  const [phase, setPhase] = useState<Phase>(still ? "done" : "measure");
  const [size, setSize] = useState<Size | null>(null);
  const v = useRef({ w: new Animated.Value(from.width), h: new Animated.Value(from.height), dots: new Animated.Value(1), cover: new Animated.Value(0) }).current;
  useEffect(() => {
    if (phase !== "grow" || !size) return;
    const ease = springEase();
    const widen = (val: Animated.Value, to: number) => Animated.timing(val, { toValue: to, duration: ARRIVE.widen, easing: ease, useNativeDriver: false });
    Animated.parallel([
      widen(v.w, size.width),
      widen(v.h, size.height),
      Animated.timing(v.dots, { toValue: 0, duration: ARRIVE.widen, easing: Easing.out(Easing.quad), useNativeDriver: false }),
      Animated.timing(v.cover, { toValue: 1, duration: ARRIVE.sweep, easing: Easing.inOut(Easing.quad), useNativeDriver: false }),
    ]).start(({ finished }) => finished && setPhase("done"));
  }, [phase, size]);

  if (still) return <Land on style={styles.reply}>{<View style={styles.inner}>{children}</View>}</Land>;
  const growing = phase === "grow" && size;
  return (
    <View style={[styles.reply, phase === "done" ? styles.shape : null, growing ? { width: size.width, height: size.height } : null]} testID="reply-grow">
      <Animated.View
        style={growing ? [styles.shape, styles.growing, { width: v.w, height: v.h }] : null}
        onLayout={
          phase === "measure"
            ? (e) => {
                setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height });
                setPhase("grow");
              }
            : undefined
        }
      >
        <View style={[styles.inner, phase === "measure" ? styles.hidden : null, growing ? { position: "absolute", left: 0, bottom: 0, width: size.width, height: size.height } : null]}>{children}</View>
        {growing ? (
          <Animated.View
            pointerEvents="none"
            style={[styles.cover, { width: size.width + EDGE * 3, transform: [{ translateX: v.cover.interpolate({ inputRange: [0, 1], outputRange: [-EDGE * 3, size.width + EDGE * 3] }) }] }]}
          >
            {[0.35, 0.65, 0.9].map((o) => (
              <View key={o} style={[styles.edge, { opacity: o }]} />
            ))}
            <View style={styles.solid} />
          </Animated.View>
        ) : null}
      </Animated.View>
      {phase !== "done" ? (
        <Animated.View pointerEvents="none" style={[styles.waiting, styles.stand, { width: from.width, height: from.height, opacity: v.dots }]}>
          <Dots />
        </Animated.View>
      ) : null}
    </View>
  );
}

/** The cover's soft leading edge: three strips this wide. */
const EDGE = 10;

const styles = StyleSheet.create({
  waitingRow: { alignSelf: "flex-start" },
  waiting: { backgroundColor: C.bubble, borderRadius: BUBBLE_RADIUS, paddingHorizontal: 18, height: DOTS_SIZE.height, minWidth: DOTS_SIZE.width, alignItems: "center", justifyContent: "center" },
  dots: { flexDirection: "row", gap: 5, alignItems: "center" },
  dot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: C.muted },
  reply: { alignSelf: "flex-start", maxWidth: "92%" },
  shape: { backgroundColor: C.bubble, borderRadius: BUBBLE_RADIUS },
  growing: { position: "absolute", left: 0, bottom: 0, overflow: "hidden" },
  inner: { paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
  hidden: { opacity: 0 },
  stand: { position: "absolute", left: 0, bottom: 0 },
  cover: { position: "absolute", top: 0, bottom: 0, left: 0, flexDirection: "row" },
  edge: { width: EDGE, backgroundColor: C.bubble },
  solid: { flex: 1, backgroundColor: C.bubble },
});
