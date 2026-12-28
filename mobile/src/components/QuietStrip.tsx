// Settings › Notifications' day strip (S108): a strip of the day from 6 PM,
// quiet hours as a night band with a moon and stars, each check-in a small
// sun on a stem, the morning brief a sunrise where it's sent, and the hours
// along the ground. Quiet hours' two edges are handles, dragged in 15-minute
// steps with a selection tap at each, saved once when let go; VoiceOver
// adjusts them a step at a time. Views and Animated only (no SVG in the
// build); the time math is the shared src/nebula/quietStrip.ts.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { minutesOf, type PushPrefs } from "@shared/nebula/pushPrefs";
import { clock24, clockWords, dragTo, hourLabels, nightBands, nudge, STARS, stripSpan, stripSummary, stripTimes, xOf } from "@shared/nebula/quietStrip";
import { haptic } from "@/lib/haptics";
import { SPRING } from "@/lib/joy";
import { native, useReduceMotion } from "@/lib/motion";
import { C, LH, R, T } from "@/theme";
import { EDGE } from "@/lib/edge";

type Edge = "from" | "to";
type Edges = Record<Edge, number>;

const H24 = clock24();
/** The sky, and the ground under it where the hours are. */
const SKY = 84;
const GROUND = 20;
const NIGHT = "#0a0e22";
/** Moon, stars and handles: ivory over the night, whatever the theme. */
const MOONLIGHT = "#f4eddd";
const GROUND_C = "#161c2d";
/** Day into night over a few slices, as there are no gradients. */
const DUSK = ["#1b2236", "#161c33", "#11162d", "#0d1228"];
const DAWN = ["#2a2537", "#221f36", "#18182f", "#0f1227"];
const SLICE = 5;
/** VoiceOver's steps are saved once they stop for this long. */
const ADJUST_SAVE_MS = 900;
const KEYS = { from: "quietFrom", to: "quietTo" } as const;

export function QuietStrip({ p, disabled, h24 = H24, onSave }: { p: PushPrefs; disabled?: boolean; h24?: boolean; onSave(key: "quietFrom" | "quietTo", clock: number): void }) {
  const [width, setWidth] = useState(0);
  // Where the edges are while one is moved, until it's saved.
  const [edges, setEdges] = useState<Edges | null>(null);
  // The edge held, and the strip's length frozen while it is, so the hours don't slide under the finger.
  const [held, setHeld] = useState<{ edge: Edge; span: number } | null>(null);
  const saved: Edges = { from: minutesOf(p.quietFrom)!, to: minutesOf(p.quietTo)! };
  const now = edges ?? saved;
  const t = stripTimes(p, now);
  const span = held?.span ?? stripSpan(t);
  const x = (clock: number) => xOf(clock, span, width);

  const latest = useRef({ now, saved, onSave });
  latest.current = { now, saved, onSave };
  const pending = useRef<Partial<Record<Edge, ReturnType<typeof setTimeout>>>>({});
  const flush = (edge: Edge, clock: number) => {
    clearTimeout(pending.current[edge]);
    delete pending.current[edge];
    if (clock !== latest.current.saved[edge]) latest.current.onSave(KEYS[edge], clock);
    setEdges(null);
  };
  // Leaving the page saves a VoiceOver change still waiting.
  useEffect(
    () => () => {
      for (const edge of Object.keys(pending.current) as Edge[]) {
        clearTimeout(pending.current[edge]);
        const clock = latest.current.now[edge];
        if (clock !== latest.current.saved[edge]) latest.current.onSave(KEYS[edge], clock);
      }
    },
    [],
  );

  const handle = (edge: Edge) => ({
    edge,
    clock: now[edge],
    other: now[edge === "from" ? "to" : "from"],
    x: x(now[edge]),
    span,
    width,
    label: edge === "from" ? "Quiet hours start" : "Quiet hours end",
    words: clockWords(now[edge], h24),
    disabled: !!disabled,
    onGrab: () => setHeld({ edge, span }),
    onStep: (clock: number) => {
      haptic.tap();
      setEdges((e) => ({ ...(e ?? latest.current.saved), [edge]: clock }));
    },
    onDrop: (clock: number | null) => {
      setHeld(null);
      if (clock === null) setEdges(null);
      else flush(edge, clock);
    },
    onAdjust: (dir: 1 | -1) => {
      const cur = latest.current.now;
      const clock = nudge(cur[edge], dir, cur[edge === "from" ? "to" : "from"]);
      haptic.tap();
      setEdges({ ...cur, [edge]: clock });
      clearTimeout(pending.current[edge]);
      pending.current[edge] = setTimeout(() => flush(edge, clock), ADJUST_SAVE_MS);
    },
  });

  const bands = nightBands(t.quiet, span);
  const moonBand = bands.reduce<(typeof bands)[number] | null>((a, b) => (!a || b.end - b.start > a.end - a.start ? b : a), null);
  const heldX = held ? x(now[held.edge]) : 0;
  const summary = stripSummary({ ...p, quietFrom: clockText(now.from), quietTo: clockText(now.to) }, h24);
  const describe = [
    t.quiet ? `Quiet hours ${clockWords(t.quiet.from, h24)} to ${clockWords(t.quiet.to, h24)}` : "Quiet hours off",
    t.checkIns.length ? `Check-ins at ${t.checkIns.map((c) => clockWords(c.clock, h24)).join(" and ")}` : "No check-ins",
    t.brief === null ? "Morning brief off" : `Morning brief at ${clockWords(t.brief, h24)}`,
  ].join(". ");

  return (
    <View style={[styles.card, disabled && styles.off]}>
      <Text style={styles.summary} accessibilityRole="header" testID="quiet-summary">
        {summary}
      </Text>
      <View style={styles.strip} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} testID="quiet-strip">
        <View style={styles.sky} accessible accessibilityRole="image" accessibilityLabel={describe}>
          {width > 0 ? (
            <>
              {bands.map((b, i) => (
                <Night key={i} start={(b.start / span) * width} end={(b.end / span) * width} edgeL={b.start > 0} edgeR={b.end < span} span={span} width={width} moon={b === moonBand} />
              ))}
              {t.brief !== null ? <Sunrise x={x(t.brief)} /> : null}
              {t.checkIns.map((c) => (
                <Sun key={c.clock} x={x(c.clock)} faded={c.quiet} testID={`checkin-${c.clock}`} />
              ))}
              <View style={styles.ground}>
                {hourLabels(span, width, h24).map((l, i, all) => (
                  <Text
                    key={l.s}
                    allowFontScaling={false}
                    style={[styles.hour, i === 0 ? { left: 6 } : i === all.length - 1 && l.s === span ? { right: 6 } : { left: (l.s / span) * width - 24, width: 48, textAlign: "center" }]}
                  >
                    {l.label}
                  </Text>
                ))}
              </View>
            </>
          ) : null}
        </View>
        {width > 0 && t.quiet ? (
          <>
            <Handle {...handle("from")} held={held?.edge === "from"} />
            <Handle {...handle("to")} held={held?.edge === "to"} />
          </>
        ) : null}
        {held ? (
          <View pointerEvents="none" style={[styles.bubble, { left: Math.min(Math.max(heldX - 40, -4), width - 76) }]}>
            <Text style={styles.bubbleText} allowFontScaling={false}>
              {clockWords(now[held.edge], h24)}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Key mark={<Moon size={12} bg={C.panel} color={C.text} />} text="Quiet hours" />
        <Key mark={<View style={styles.keySun} />} text="Check-ins" />
        <Key mark={<View style={styles.keyRise} />} text="Morning brief" off={t.brief === null} />
      </View>
    </View>
  );
}

const clockText = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** One stretch of night: the band, a fade into it either side, the stars
 *  that fall in it (fixed to the sky, so moving an edge uncovers more), and
 *  the moon over the longest stretch. */
function Night({ start, end, edgeL, edgeR, span, width, moon }: { start: number; end: number; edgeL: boolean; edgeR: boolean; span: number; width: number; moon: boolean }) {
  const still = useReduceMotion();
  const twinkle = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(twinkle, { toValue: 1, duration: 2400, easing: Easing.inOut(Easing.sin), useNativeDriver: native }),
        Animated.timing(twinkle, { toValue: 0, duration: 2400, easing: Easing.inOut(Easing.sin), useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [still, twinkle]);
  const dim = twinkle.interpolate({ inputRange: [0, 1], outputRange: [0.85, 0.25] });
  const w = end - start;
  return (
    <>
      {edgeL ? DUSK.map((c, i) => <View key={`l${i}`} style={[styles.slice, { left: start - (DUSK.length - i) * SLICE, backgroundColor: c }]} />) : null}
      {edgeR ? DAWN.map((c, i) => <View key={`r${i}`} style={[styles.slice, { left: end + (DAWN.length - 1 - i) * SLICE, backgroundColor: c }]} />) : null}
      <View style={[styles.night, { left: start, width: w }]}>
        {STARS.map((s, i) => {
          const sx = (s.s / span) * width - start;
          if (sx < 3 || sx > w - 3) return null;
          const dot = { left: sx, top: 6 + s.y * (SKY - 24), width: s.r * 2, height: s.r * 2, borderRadius: s.r };
          return i % 4 === 0 ? (
            <Animated.View key={i} style={[styles.star, dot, { opacity: dim }]} />
          ) : (
            <View key={i} style={[styles.star, dot, { opacity: s.r > 1 ? 0.8 : 0.5 }]} />
          );
        })}
        {moon && w > 36 ? (
          <View style={[styles.moon, { left: w / 2 - 15 }]}>
            <Moon size={16} bg={NIGHT} />
          </View>
        ) : null}
      </View>
    </>
  );
}

/** A crescent: a disc with its shadow cut by one in the sky's colour. */
function Moon({ size, bg, color = MOONLIGHT }: { size: number; bg: string; color?: string }) {
  return (
    <View style={{ width: size, height: size }}>
      <View style={{ width: size, height: size, borderRadius: size, backgroundColor: color }} />
      <View style={{ position: "absolute", top: -size * 0.12, left: size * 0.3, width: size * 0.86, height: size * 0.86, borderRadius: size, backgroundColor: bg }} />
    </View>
  );
}

/** A check-in: a small sun with its rays, on a stem down to the ground. */
function Sun({ x, faded, testID }: { x: number; faded: boolean; testID?: string }) {
  return (
    <View style={[styles.sunAt, { left: x - 13 }, faded && { opacity: 0.35 }]} testID={testID}>
      <View style={styles.sunHalo} />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((r) => (
        <View key={r} style={[styles.rayBox, { transform: [{ rotate: `${r}deg` }] }]}>
          <View style={styles.ray} />
        </View>
      ))}
      <View style={styles.sunDisc} />
      <View style={styles.stem} />
    </View>
  );
}

/** The brief: a sun half up from the ground, with its glow. */
function Sunrise({ x }: { x: number }) {
  return (
    <View style={[styles.rise, { left: x - 32 }]} testID="brief-mark">
      <View style={[styles.glow, { width: 64, height: 64, opacity: 0.1 }]} />
      <View style={[styles.glow, { width: 40, height: 40, opacity: 0.18 }]} />
      <View style={[styles.glow, { width: 20, height: 20, opacity: 1 }]} />
    </View>
  );
}

function Key({ mark, text, off }: { mark: ReactNode; text: string; off?: boolean }) {
  return (
    <View style={[styles.key, off && { opacity: 0.6 }]}>
      {mark}
      <Text style={styles.keyText}>{text}</Text>
    </View>
  );
}

interface HandleProps {
  edge: Edge;
  clock: number;
  other: number;
  x: number;
  span: number;
  width: number;
  label: string;
  words: string;
  disabled: boolean;
  held: boolean;
  onGrab(): void;
  onStep(clock: number): void;
  onDrop(clock: number | null): void;
  onAdjust(dir: 1 | -1): void;
}

/** One edge of quiet hours: a line through the sky with a knob, 44 points
 *  wide to the finger, adjustable to VoiceOver. */
function Handle(props: HandleProps) {
  const still = useReduceMotion();
  const ref = useRef(props);
  ref.current = props;
  const was = useRef({ grabbed: 0, last: 0 });
  const grow = useSharedValue(1);
  const grab = () => {
    was.current = { grabbed: ref.current.clock, last: ref.current.clock };
    ref.current.onGrab();
    haptic.press();
  };
  const move = (dx: number) => {
    const { width, span, other } = ref.current;
    const { grabbed, last } = was.current;
    const next = dragTo({ grabbed, dx, width, span, other, last });
    if (next === last) return;
    was.current.last = next;
    ref.current.onStep(next);
  };
  const drop = () => ref.current.onDrop(was.current.last !== was.current.grabbed ? was.current.last : null);
  // Sideways it's the edge's; up and down, the page's.
  const pan = usePanGesture({
    enabled: !props.disabled,
    activeOffsetX: [-3, 3],
    failOffsetY: [-12, 12],
    onActivate: () => {
      "worklet";
      if (!still) grow.value = withSpring(1.3, SPRING.ui);
      scheduleOnRN(grab);
    },
    onUpdate: (e) => {
      "worklet";
      scheduleOnRN(move, e.translationX);
    },
    onDeactivate: () => {
      "worklet";
      grow.value = still ? 1 : withSpring(1, SPRING.ui);
      scheduleOnRN(drop);
    },
  });
  const knob = useAnimatedStyle(() => ({ transform: [{ scale: grow.value }] }));
  return (
    <GestureDetector gesture={pan}>
    <View
      collapsable={false}
      style={[styles.handle, { left: props.x - 22 }]}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={props.label}
      accessibilityValue={{ text: props.words }}
      accessibilityState={{ disabled: props.disabled }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(e) => !props.disabled && props.onAdjust(e.nativeEvent.actionName === "increment" ? 1 : -1)}
      testID={`quiet-${props.edge}`}
      hitSlop={{ top: 8, bottom: 8 }}
    >
      <View style={[styles.line, props.held && { backgroundColor: C.accent }]} />
      <Reanimated.View style={[styles.knob, props.held && { backgroundColor: C.accent }, knob]} />
    </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  card: { ...EDGE, backgroundColor: C.panel, borderRadius: R.card, padding: 16, gap: 14 },
  off: { opacity: 0.45 },
  summary: { color: C.text, fontSize: T.label, lineHeight: LH.label, fontWeight: "600" },
  strip: { height: SKY + GROUND, marginTop: 4 },
  sky: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: C.raised, borderRadius: R.row, overflow: "hidden" },
  night: { position: "absolute", top: 0, bottom: GROUND, backgroundColor: NIGHT, overflow: "hidden" },
  slice: { position: "absolute", top: 0, bottom: GROUND, width: SLICE },
  star: { position: "absolute", backgroundColor: MOONLIGHT },
  moon: { position: "absolute", top: 8, width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  ground: { position: "absolute", left: 0, right: 0, bottom: 0, height: GROUND, backgroundColor: GROUND_C, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  hour: { position: "absolute", top: 3, color: "#a9abb8", fontSize: T.tiny, lineHeight: 14 },
  sunAt: { position: "absolute", top: 8, width: 26, bottom: GROUND, alignItems: "center" },
  sunHalo: { position: "absolute", top: 0, width: 26, height: 26, borderRadius: 13, backgroundColor: C.amber, opacity: 0.14 },
  rayBox: { position: "absolute", top: 0, width: 26, height: 26, alignItems: "center" },
  ray: { width: 1.5, height: 4, borderRadius: 1, marginTop: 1.5, backgroundColor: C.amber, opacity: 0.8 },
  sunDisc: { position: "absolute", top: 8, width: 10, height: 10, borderRadius: 5, backgroundColor: C.amber },
  stem: { position: "absolute", top: 26, bottom: 0, width: 1, backgroundColor: C.amber, opacity: 0.3 },
  rise: { position: "absolute", bottom: GROUND - 32, width: 64, height: 64, alignItems: "center", justifyContent: "center" },
  glow: { position: "absolute", borderRadius: 32, backgroundColor: C.accent },
  handle: { position: "absolute", top: -4, bottom: GROUND - 4, width: 44, alignItems: "center", justifyContent: "center" },
  line: { position: "absolute", top: 4, bottom: 4, width: 2, borderRadius: 1, backgroundColor: MOONLIGHT, opacity: 0.9 },
  knob: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: MOONLIGHT,
    borderWidth: 3,
    borderColor: NIGHT,
    shadowColor: "#000",
    shadowOpacity: 0.4,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  bubble: { position: "absolute", top: 4, width: 80, alignItems: "center" },
  bubbleText: { color: C.accentInk, backgroundColor: C.accent, fontSize: T.caption, fontWeight: "700", paddingHorizontal: 8, paddingVertical: 3, borderRadius: R.pill, overflow: "hidden" },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 16 },
  key: { flexDirection: "row", alignItems: "center", gap: 6 },
  keyText: { color: C.muted, fontSize: T.caption },
  keySun: { width: 9, height: 9, borderRadius: 5, backgroundColor: C.amber },
  keyRise: { width: 12, height: 6, borderTopLeftRadius: 6, borderTopRightRadius: 6, backgroundColor: C.accent },
});
