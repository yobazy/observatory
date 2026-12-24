// Keeps where you're typing in sight when a bar and the keyboard take their
// room from a form. iOS does it only against the keyboard's own top, so what
// it scrolls to would sit under a bar drawn above that. Android and the
// browser see to it themselves.
import { useEffect, useRef } from "react";
import { Keyboard, Platform } from "react-native";
import { stillNow } from "@/lib/motion";
import type { GestureResponderEvent, LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollView, TextInput } from "react-native";

type Page = React.ComponentRef<typeof ScrollView>;
type Box = React.ComponentRef<typeof TextInput>;
/** Room left under it, and how far under a finger its line can reach. */
const ROOM = 16;
const LINE = 14;

/** Where a finger went down in a box, and how tall the box was then. */
type Tap = { y: number; h: number };

/** How far to scroll so what ends at `end` shows in a page `tall` high that's at `at`; null when it does. */
export const scrollFor = (end: number, tall: number, at: number): number | null => (end + ROOM - tall > at ? end + ROOM - tall : null);

/** `page` goes on the ScrollView, `box()` on each text box in it. */
export function useInSight() {
  const ref = useRef<Page>(null);
  const tall = useRef(0);
  const at = useRef(0);
  const typing = useRef<{ box: Box; tap: Tap | null } | null>(null);
  const show = () => {
    const now = typing.current;
    const inner = ref.current?.getInnerViewRef();
    if (Platform.OS !== "ios" || !now || !inner || !tall.current) return;
    now.box.measureLayout(inner, (_x, y, _w, h) => {
      // Tapped in a long draft, the cursor is under the finger, and as much
      // further down as the box has grown since. Else it's after the last
      // word: a box that all fit when tapped has grown by typing on.
      const { tap } = now;
      const end = tap && tap.h > tall.current ? Math.min(h, tap.y + LINE + Math.max(0, h - tap.h)) : h;
      const to = scrollFor(y + end, tall.current, at.current);
      if (to !== null) ref.current?.scrollTo({ y: to, animated: !stillNow() });
    });
  };
  // Once more with the keyboard in place: nothing to do when that was enough.
  const settled = useRef(show);
  settled.current = show;
  useEffect(() => {
    const sub = Keyboard.addListener("keyboardDidShow", () => settled.current());
    return () => sub.remove();
  }, []);
  const box = (r: React.RefObject<Box | null>, tap: React.RefObject<Tap | null>) => ({
    ref: r,
    onPressIn: (e: GestureResponderEvent) => {
      const y = e.nativeEvent.locationY;
      const inner = ref.current?.getInnerViewRef();
      if (inner) r.current?.measureLayout(inner, (_x, _y, _w, h) => void (tap.current = { y, h }));
      // Already in use: the cursor moves, and no focus says so.
      if (typing.current && typing.current.box === r.current) typing.current.tap = tap.current;
    },
    onFocus: () => {
      if (r.current) typing.current = { box: r.current, tap: tap.current };
      show();
    },
    onBlur: () => {
      if (typing.current?.box === r.current) typing.current = null;
      tap.current = null;
    },
  });
  return {
    page: {
      ref,
      onLayout: (e: LayoutChangeEvent) => {
        tall.current = e.nativeEvent.layout.height;
        // Told before iOS has the page at that height, when it would stop the scroll short.
        requestAnimationFrame(show);
      },
      onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void (at.current = e.nativeEvent.contentOffset.y),
      scrollEventThrottle: 16,
    },
    task: box(useRef<Box>(null), useRef<Tap>(null)),
    branch: box(useRef<Box>(null), useRef<Tap>(null)),
  };
}
