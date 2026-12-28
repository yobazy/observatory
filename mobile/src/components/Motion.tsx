// The app's small motions (S82), each on the native driver (transform and
// opacity only, so lists never relayout for them), each short and never in
// the way of a tap, and each still under Reduce Motion: a button that gives
// under the finger, a pick that pops, a sparkle burst for the rare moment
// that earns one, a ring for a thread just started, a face breathing while
// it works, a count rolling to its new number, and placeholders that pulse
// while content loads.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Pressable, StyleSheet, View, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { DUR, POP_SCALE, PRESS_SCALE, SPRING } from "@/lib/joy";
import { native, useReduceMotion } from "@/lib/motion";
import { useAwake } from "@/nebula/asleep";
import { C } from "@/theme";

const APressable = Animated.createAnimatedComponent(Pressable);

/** A Pressable that shrinks a hair while it's held and springs back, and
 *  pops when `pop` turns true (an option picked). The press runs on press-in,
 *  so the tap itself is never waited on. */
export function Press({ style, pop, scaleTo = PRESS_SCALE, onPressIn, onPressOut, ...rest }: Omit<PressableProps, "style"> & { style?: StyleProp<ViewStyle>; pop?: boolean; scaleTo?: number }) {
  const still = useReduceMotion();
  const s = useRef(new Animated.Value(1)).current;
  const was = useRef(pop);
  useEffect(() => {
    if (still) s.setValue(1);
    else if (pop && !was.current) {
      s.setValue(POP_SCALE);
      Animated.spring(s, { toValue: 1, ...SPRING.pop, useNativeDriver: native }).start();
    }
    was.current = pop;
  }, [pop, still, s]);
  return (
    <APressable
      {...rest}
      onPressIn={(e) => {
        if (!still) Animated.timing(s, { toValue: scaleTo, duration: DUR.press, easing: Easing.out(Easing.quad), useNativeDriver: native }).start();
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        if (!still) Animated.spring(s, { toValue: 1, ...SPRING.release, useNativeDriver: native }).start();
        onPressOut?.(e);
      }}
      style={[style, { transform: [{ scale: s }] }]}
    />
  );
}

/** What's in it changed for something else (`k`): the new one comes up to
 *  size as it fades in, where the old one was. The first is simply there. */
export function Swap({ k, children }: { k: string; children: ReactNode }) {
  const still = useReduceMotion();
  const t = useRef(new Animated.Value(1)).current;
  const was = useRef(k);
  useLayoutEffect(() => {
    if (was.current === k) return;
    was.current = k;
    t.setValue(0);
    Animated.timing(t, { toValue: 1, duration: DUR.quick, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  }, [k, t]);
  const grow = still ? null : { transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] };
  return <Animated.View style={[{ opacity: t }, grow]}>{children}</Animated.View>;
}

/** Springs from `from` back to its size each time `on` turns true: a tab's
 *  icon as it's chosen. */
export function Pop({ on, from = 0.82, children }: { on: boolean; from?: number; children: ReactNode }) {
  const still = useReduceMotion();
  const s = useRef(new Animated.Value(1)).current;
  const was = useRef(on);
  useEffect(() => {
    if (still) s.setValue(1);
    else if (on && !was.current) {
      s.setValue(from);
      Animated.spring(s, { toValue: 1, ...SPRING.pop, useNativeDriver: native }).start();
    }
    was.current = on;
  }, [on, still, s, from]);
  return <Animated.View style={{ transform: [{ scale: s }] }}>{children}</Animated.View>;
}

/** Comes in with a short rise and fade the first time it's drawn. */
export function Appear({ children, style, delay = 0, from = 6 }: { children: ReactNode; style?: StyleProp<ViewStyle>; delay?: number; from?: number }) {
  const still = useReduceMotion();
  const t = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => {
    if (still) return t.setValue(1);
    Animated.timing(t, { toValue: 1, duration: DUR.base, delay, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  }, []);
  const y = t.interpolate({ inputRange: [0, 1], outputRange: [from, 0] });
  return <Animated.View style={[style, { opacity: t, transform: [{ translateY: y }] }]}>{children}</Animated.View>;
}

const SPARK = [C.accent, C.done, C.running, C.amber, C.waiting, C.text];

/** A burst of little sparks from the middle of whatever it covers, once,
 *  in 650 ms; nothing under Reduce Motion. It never takes a touch. */
export function Burst({ count = 14, radius = 70 }: { count?: number; radius?: number }) {
  const still = useReduceMotion();
  const t = useRef(new Animated.Value(0)).current;
  const sparks = useRef(
    Array.from({ length: count }, (_, i) => {
      const a = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
      const r = radius * (0.6 + Math.random() * 0.5);
      return { x: Math.cos(a) * r, y: Math.sin(a) * r, spin: (Math.random() - 0.5) * 540, color: SPARK[i % SPARK.length], w: i % 3 ? 5 : 7, h: i % 3 ? 9 : 7 };
    }),
  ).current;
  useEffect(() => {
    if (still) return;
    Animated.timing(t, { toValue: 1, duration: DUR.burst, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  }, []);
  if (still) return null;
  const opacity = t.interpolate({ inputRange: [0, 0.15, 0.7, 1], outputRange: [0, 1, 1, 0] });
  return (
    <View pointerEvents="none" style={styles.burst} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {sparks.map((p, i) => (
        <Animated.View
          key={i}
          style={{
            position: "absolute",
            width: p.w,
            height: p.h,
            borderRadius: 2,
            backgroundColor: p.color,
            opacity,
            transform: [
              { translateX: t.interpolate({ inputRange: [0, 1], outputRange: [0, p.x] }) },
              { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [0, p.y] }) },
              { rotate: t.interpolate({ inputRange: [0, 1], outputRange: ["0deg", `${p.spin}deg`] }) },
              { scale: t.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0.4, 1, 0.7] }) },
            ],
          }}
        />
      ))}
    </View>
  );
}

/** A ring going out from a dot, twice: "it's running". */
export function Ripple({ size, color = C.running }: { size: number; color?: string }) {
  const still = useReduceMotion();
  const t = useRef(new Animated.Value(0)).current;
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (still) return;
    const one = Animated.timing(t, { toValue: 1, duration: 700, easing: Easing.out(Easing.quad), useNativeDriver: native });
    Animated.sequence([one, Animated.timing(t, { toValue: 0, duration: 0, useNativeDriver: native }), Animated.timing(t, { toValue: 1, duration: 700, easing: Easing.out(Easing.quad), useNativeDriver: native })]).start(() => setDone(true));
  }, []);
  if (still || done) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 2,
        borderColor: color,
        opacity: t.interpolate({ inputRange: [0, 1], outputRange: [0.8, 0] }),
        transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.6, 2.6] }) }],
      }}
    />
  );
}

/** Breathes, a slow small swell, while `on`. */
export function Breathe({ on, children }: { on: boolean; children: ReactNode }) {
  const awake = useAwake();
  const still = useReduceMotion();
  const s = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (still || !awake) return s.setValue(1);
    if (!on) {
      Animated.timing(s, { toValue: 1, duration: DUR.quick, useNativeDriver: native }).start();
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(s, { toValue: 1.05, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: native }),
        Animated.timing(s, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [on, still, awake, s]);
  return <Animated.View style={{ transform: [{ scale: s }] }}>{children}</Animated.View>;
}

/** A count that rolls to its new value: the new number rises into place.
 *  The first number is simply there. */
export function RollingCount({ value, style, grows }: { value: number; style?: StyleProp<TextStyle>; /** As far as it grows with iOS's text size. */ grows?: number }) {
  const still = useReduceMotion();
  const t = useRef(new Animated.Value(1)).current;
  const last = useRef(value);
  const [dir, setDir] = useState(1);
  // Before it's drawn, so the new number is never seen in place first.
  useLayoutEffect(() => {
    if (value === last.current) return;
    setDir(value > last.current ? 1 : -1);
    last.current = value;
    if (still) return t.setValue(1);
    t.setValue(0);
    Animated.timing(t, { toValue: 1, duration: DUR.base, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  }, [value, still, t]);
  const y = t.interpolate({ inputRange: [0, 1], outputRange: [dir * 8, 0] });
  return <Animated.Text maxFontSizeMultiplier={grows} style={[style, { opacity: t, transform: [{ translateY: y }] }]}>{value}</Animated.Text>;
}

/** Grey rows pulsing gently where content is on its way, in place of a
 *  spinner, shaped like what's coming. */
export function Skeleton({ rows = 3, kind = "rows", label = "Loading" }: { rows?: number; kind?: "rows" | "bubbles"; label?: string }) {
  const still = useReduceMotion();
  const awake = useAwake();
  const o = useRef(new Animated.Value(0.55)).current;
  useEffect(() => {
    if (still || !awake) return o.setValue(0.7);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(o, { toValue: 1, duration: 750, easing: Easing.inOut(Easing.sin), useNativeDriver: native }),
        Animated.timing(o, { toValue: 0.55, duration: 750, easing: Easing.inOut(Easing.sin), useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [still, awake, o]);
  return (
    <Animated.View style={{ opacity: o }} accessibilityLabel={label} accessibilityRole="progressbar">
      {Array.from({ length: rows }, (_, i) =>
        kind === "rows" ? (
          <View key={i} style={styles.row}>
            <View style={styles.dot} />
            <View style={{ flex: 1, gap: 7 }}>
              <View style={[styles.bar, { width: `${62 - ((i * 17) % 30)}%` }]} />
              <View style={[styles.bar, styles.thin, { width: `${84 - ((i * 23) % 40)}%` }]} />
            </View>
          </View>
        ) : (
          <View key={i} style={[styles.bubble, i % 2 ? styles.mine : null, { width: `${i % 2 ? 55 : 78 - i * 6}%`, height: i % 2 ? 38 : 64 }]} />
        ),
      )}
    </Animated.View>
  );
}

/** Over a page until it's ready, then fading off it, so what was read comes up
 *  through its placeholders rather than in their place. `children`: the
 *  placeholders. */
export function Veil({ on, children }: { on: boolean; children: ReactNode }) {
  const t = useRef(new Animated.Value(1)).current;
  const [there, setThere] = useState(on);
  if (on && !there) setThere(true);
  useEffect(() => {
    if (on) return t.setValue(1);
    const fade = Animated.timing(t, { toValue: 0, duration: DUR.base, easing: Easing.out(Easing.quad), useNativeDriver: native });
    fade.start(({ finished }) => finished && setThere(false));
    return () => fade.stop();
  }, [on, t]);
  if (!there) return null;
  return (
    <Animated.View style={[styles.veil, { opacity: t }]} pointerEvents="none">
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  veil: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, justifyContent: "flex-end", paddingBottom: 14, backgroundColor: C.night },
  burst: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 14, paddingHorizontal: 16 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.raised, marginTop: 4, marginLeft: 6 },
  bar: { height: 12, borderRadius: 6, backgroundColor: C.raised },
  thin: { height: 10, backgroundColor: C.line },
  bubble: { borderRadius: 16, backgroundColor: C.raised, marginVertical: 7, marginHorizontal: 16 },
  mine: { alignSelf: "flex-end", backgroundColor: C.line },
});
