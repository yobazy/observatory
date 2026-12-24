// Your message becoming its bubble (S111), as Duet's: it leaves the reply
// box as a shape the box's width, its text on the left, which shrinks and
// slides up and right into the bubble over MORPH_MS on the spring's curve.
// FLIP: laid out where it belongs (hidden for that one pass), measured, put
// at the box's frame (lib/morph, kept by the Composer at the tap) and let
// go. It narrows without its width changing (its ends are drawn apart and
// slide together), so nothing is laid out again on the way and it all runs
// off the JS thread. Under Reduce Motion it's simply there.
import { useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { MORPH_MS } from "@shared/nebula/motion";
import { MINE_PLAIN } from "@/lib/bubbles";
import { springEase } from "@/lib/glide";
import { frameOf, type Frame } from "@/lib/morph";
import { native, useReduceMotion } from "@/lib/motion";
import { BUBBLE_RADIUS, YouBubble, youStyle } from "./Bubble";

export function SentBubble({ text, tint = MINE_PLAIN, dim, from }: { text: string; tint?: string; dim?: boolean; from: Frame | null }) {
  const still = useReduceMotion();
  if (!from || still) return <YouBubble text={text} tint={tint} dim={dim} />;
  return <Morph text={text} tint={tint} dim={dim} from={from} />;
}

/** Where it goes from: how far right of its place, how far down, and how
 *  much wider it was. */
type Way = { x: number; y: number; wider: number; own: number };

function Morph({ text, tint, dim, from }: { text: string; tint: string; dim?: boolean; from: Frame }) {
  const s = youStyle();
  const ref = useRef<ComponentRef<typeof View>>(null);
  /** 1 at the box, 0 in its place. */
  const t = useRef(new Animated.Value(1)).current;
  const [way, setWay] = useState<Way | null>(null);
  const [on, setOn] = useState(true);
  useLayoutEffect(() => {
    const me = frameOf(ref.current);
    if (!me) return setOn(false);
    // Right-aligned, so the bubble's right edge is what it slides to as it narrows.
    setWay({ x: from.x + from.width - (me.x + me.width), y: from.y - me.y, wider: Math.max(0, from.width - me.width), own: me.width });
  }, []);
  // Once it's drawn at the box: let it go.
  useLayoutEffect(() => {
    if (way) Animated.timing(t, { toValue: 0, duration: MORPH_MS, easing: springEase(), useNativeDriver: native }).start(({ finished }) => finished && setOn(false));
  }, [way, t]);
  const at = (far: number, near = 0) => t.interpolate({ inputRange: [0, 1], outputRange: [near, far] });
  const moving = on && way;
  // The span between its two round ends, at its widest and in its place.
  const span = way ? Math.max(1, way.wider + way.own - 2 * BUBBLE_RADIUS) : 1;
  const rest = way ? Math.max(0, way.own - 2 * BUBBLE_RADIUS) : 0;
  return (
    // Hidden for the one pass it's measured in.
    <Animated.View style={[s.wrap, moving ? { transform: [{ translateX: at(way.x) }, { translateY: at(way.y) }] } : on ? styles.hidden : null]} testID="send-morph">
      <View ref={ref} style={[s.shape, moving ? null : { backgroundColor: tint }, dim ? s.dim : null]}>
        {/* Its shape on the way: a round end sliding in from the left, the
            one it keeps on the right, and a plain span between that narrows. */}
        {moving ? (
          <>
            <Animated.View style={[styles.end, { backgroundColor: tint, transform: [{ translateX: at(-way.wider) }] }]} />
            <View style={[styles.end, { backgroundColor: tint }]} />
            <Animated.View style={[styles.span, { backgroundColor: tint, width: span, transform: [{ scaleX: at(1, rest / span) }] }]} />
          </>
        ) : null}
        <Animated.Text style={[s.text, moving ? { transform: [{ translateX: at(-way.wider) }] } : null]} selectable>
          {text}
        </Animated.Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  hidden: { opacity: 0 },
  end: { ...StyleSheet.absoluteFill, borderRadius: BUBBLE_RADIUS },
  span: { position: "absolute", top: 0, bottom: 0, right: BUBBLE_RADIUS, transformOrigin: "right" },
});
