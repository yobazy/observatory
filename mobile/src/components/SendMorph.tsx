// Your message becoming its bubble (S111), as Duet's: it leaves the reply
// box as a shape the box's width, its text on the left, which shrinks and
// slides up and right into the bubble over MORPH_MS on the spring's curve.
// FLIP: laid out where it belongs (hidden for that one pass), measured, put
// at the box's frame (lib/morph, kept by the Composer at the tap) and let
// go. The slide runs on the native driver; the width, which it can't drive,
// on a view of its own. Under Reduce Motion it's simply there.
import { useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { Animated, Text, type View } from "react-native";
import { MORPH_MS } from "@shared/nebula/motion";
import { MINE_PLAIN } from "@/lib/bubbles";
import { springEase } from "@/lib/glide";
import { frameOf, type Frame } from "@/lib/morph";
import { native, useReduceMotion } from "@/lib/motion";
import { YouBubble, youStyle } from "./Bubble";

/** Room between the bubble's edge and its text, either side. */
const PAD = 32;

export function SentBubble({ text, tint = MINE_PLAIN, dim, from }: { text: string; tint?: string; dim?: boolean; from: Frame | null }) {
  const still = useReduceMotion();
  if (!from || still) return <YouBubble text={text} tint={tint} dim={dim} />;
  return <Morph text={text} tint={tint} dim={dim} from={from} />;
}

function Morph({ text, tint, dim, from }: { text: string; tint: string; dim?: boolean; from: Frame }) {
  const s = youStyle();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const a = useRef({ x: new Animated.Value(0), y: new Animated.Value(0), w: new Animated.Value(from.width), o: new Animated.Value(0) }).current;
  const [own, setOwn] = useState<number | null>(null);
  const [on, setOn] = useState(true);
  useLayoutEffect(() => {
    const me = frameOf(ref.current);
    if (!me) {
      a.o.setValue(1);
      return setOn(false);
    }
    // Right-aligned, so the bubble's right edge is what it slides to as it narrows.
    a.x.setValue(from.x + from.width - (me.x + me.width));
    a.y.setValue(from.y - me.y);
    a.w.setValue(Math.max(from.width, me.width));
    a.o.setValue(1);
    setOwn(me.width);
    const ease = springEase();
    const go = (v: Animated.Value, to: number, drive: boolean) => Animated.timing(v, { toValue: to, duration: MORPH_MS, easing: ease, useNativeDriver: drive && native });
    Animated.parallel([go(a.x, 0, true), go(a.y, 0, true)]).start();
    go(a.w, me.width, false).start(({ finished }) => finished && setOn(false));
  }, []);
  const moving = on && own !== null;
  return (
    <Animated.View style={[s.wrap, on ? { opacity: a.o, transform: [{ translateX: a.x }, { translateY: a.y }] } : null]} testID="send-morph">
      <Animated.View ref={ref} style={[s.shape, { backgroundColor: tint }, dim ? s.dim : null, moving ? { width: a.w, overflow: "hidden" } : null]}>
        {/* The text keeps its own width as the shape narrows round it. */}
        <Text style={[s.text, moving ? { width: own - PAD } : null]} selectable>
          {text}
        </Text>
      </Animated.View>
    </Animated.View>
  );
}
