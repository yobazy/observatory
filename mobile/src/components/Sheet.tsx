// A bottom sheet of actions, as the web phone's Sheet.tsx: a grabber, rows
// big enough for a thumb in rounded groups, anything destructive in red at
// the bottom, and Cancel. A tap above it or Cancel closes it. S82: the dim
// fades while the sheet slides up and settles, and back down on closing
// (interruptible: opened again mid-way, it turns round); under Reduce
// Motion it fades in place. Its grabber and its rows drag it (lib/sheetDrag.ts),
// caught wherever it is, on its way or not: let go far enough down, or flung, it goes on down from the
// finger's speed; else it springs back up. The dim is as deep as the sheet is
// in, so it goes with it however it goes.
// Closed, it draws nothing: a list with five sheets pays for none of them
// when something comes in. Closing, it keeps what it said (the caller may
// have let go of what it was about). Taller than the screen, its rows
// scroll and Cancel stays in reach.
import { createContext, use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Modal, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View, type ScrollViewProps } from "react-native";
import { GestureDetector, GestureHandlerRootView, useNativeGesture } from "react-native-gesture-handler";
import Animated, { Easing, interpolate, ReduceMotion, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withSpring, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { FullWindowOverlay } from "react-native-screens";
import { DUR, SPRING } from "@/lib/joy";
import { stillNow, useReduceMotion } from "@/lib/motion";
import { UNDER, useSheetDrag } from "@/lib/sheetDrag";
import { initialWindowMetrics, useSafeAreaInsets } from "react-native-safe-area-context";
import { C, LH, R, T, TAP } from "@/theme";
import { haptic } from "@/lib/haptics";
import { useKeyboardHeight } from "@/lib/keyboard";
import { Glyph } from "@/components/icons";

export interface SheetAction {
  label: string;
  /** A word or two at the row's end: a count, where it opens. */
  detail?: string;
  /** Opens more rows: a chevron at its end. */
  more?: boolean;
  /** The one picked: ticked. */
  on?: boolean;
  /** What it does, in a few words, under the label. */
  note?: string;
  destructive?: boolean;
  /** Its symbol, where iOS draws the menu (tools.tsx). */
  symbol?: string;
  onPress(): void;
}

/** Reduce Motion: a short fade where it would slide. Its own, so not one iOS's switch turns off. */
const FADE = { duration: 150, reduceMotion: ReduceMotion.Never };

interface SheetProps {
  open: boolean;
  title?: string;
  groups?: SheetAction[][];
  onClose(): void;
  /** Once it's out of sight and iOS may show something else. */
  onGone?(): void;
  children?: ReactNode;
  /** Sits on the keyboard while it's up; off for one that makes its own room. */
  lift?: boolean;
  /** Can open while another sheet or a form is up. iOS won't present a Modal
   *  over the root's other one, and that Modal then never shows: this one is
   *  drawn over the whole window there instead. */
  above?: boolean;
  /** Can't be dragged away for now: it's busy. */
  held?: boolean;
}

/** What a sheet's own scrolling list pulls it by. */
const Pull = createContext<{ rows: ReturnType<typeof useSheetDrag>; list: ReturnType<typeof useNativeGesture>; scrolled: SharedValue<number> } | null>(null);

/** The scrolling part of a sheet that brings its own: pulled down from its
 *  top, the sheet comes along, as with its rows. One a sheet, and none of
 *  `groups` beside it. */
export function SheetScroll({ style, children, ...rest }: ScrollViewProps) {
  const pull = use(Pull);
  const own = useSharedValue(0);
  const scrolled = pull?.scrolled ?? own;
  const onScroll = useAnimatedScrollHandler((e) => {
    scrolled.value = e.contentOffset.y;
  });
  const list = (
    <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} bounces={false} {...rest} style={style}>
      {children}
    </Animated.ScrollView>
  );
  if (!pull) return list;
  return (
    <GestureDetector gesture={pull.rows}>
      <View style={{ flexShrink: 1 }} collapsable={false}>
        <GestureDetector gesture={pull.list}>{list}</GestureDetector>
      </View>
    </GestureDetector>
  );
}

export function Sheet(props: SheetProps) {
  // Kept on screen while it slides away.
  const [shown, setShown] = useState(props.open);
  if (props.open && !shown) setShown(true);
  const last = useRef(props);
  if (props.open) last.current = props;
  const gone = useCallback(() => {
    setShown(false);
    last.current.onGone?.();
  }, []);
  if (!props.open && !shown) return null;
  const { title, groups, children } = last.current;
  return <OpenSheet {...props} title={title} groups={groups} onGone={gone}>{children}</OpenSheet>;
}

/** A tab's insets count its bar, which a sheet is over: the phone's own room. */
const HOME_BAR = initialWindowMetrics?.insets.bottom ?? Infinity;

function OpenSheet({ open, title, groups, onClose, onGone, children, lift = true, above = false, held = false }: SheetProps & { onGone(): void }) {
  const keyboard = useKeyboardHeight(true, lift);
  const insets = useSafeAreaInsets();
  const still = useReduceMotion();
  const { height: screen } = useWindowDimensions();
  // How far under its place it is, in points; it starts out of sight.
  const y = useSharedValue(screen + UNDER);
  // How much of it there is, for Reduce Motion, which moves nothing.
  const fade = useSharedValue(0);
  // Not known until it's laid out, and it waits below the edge till then.
  const [measured, setMeasured] = useState(false);
  const tall = useSharedValue(0);
  const placed = useRef(false);
  const now = useRef({ open, onClose, onGone });
  now.current = { open, onClose, onGone };
  /** Let go and on its way down already: closing has nothing to add. */
  const flying = useRef(false);
  /** What the finger goes by, on the UI thread. */
  const by = useSharedValue({ open, held, still });
  useLayoutEffect(() => by.set({ open, held, still }), [by, open, held, still]);
  /** How far its rows are scrolled: they come first, the sheet after. */
  const scrolled = useSharedValue(0);
  // Let go to close. It says so as it's let go, not once it's out of sight;
  // under Reduce Motion that's all: it fades from where the finger left it.
  const letGo = useCallback(() => {
    flying.current = !stillNow();
    if (now.current.open) now.current.onClose();
  }, []);
  const landed = useCallback(() => {
    flying.current = false;
    // Whoever has it open kept it open.
    if (now.current.open) y.set(withSpring(0, SPRING.sheet));
    else now.current.onGone();
  }, [y]);
  const drag = { y, tall, by, scrolled, letGo, landed };
  const handle = useSheetDrag(drag);
  const list = useNativeGesture({});
  const rows = useSheetDrag(drag, list);
  const pull = useMemo(() => ({ rows, list, scrolled }), [rows, list, scrolled]);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrolled.value = e.contentOffset.y;
  });
  useEffect(() => {
    if (open) {
      if (!measured) return;
      flying.current = false;
      if (still) {
        y.set(0);
        fade.set(withTiming(1, FADE));
      } else {
        fade.set(1);
        // From just under the edge; opened again half way down, from there.
        if (!placed.current) y.set(tall.get() + UNDER);
        y.set(withSpring(0, SPRING.sheet));
      }
      placed.current = true;
    } else if (!flying.current) {
      const gone = (finished?: boolean) => {
        "worklet";
        if (finished) scheduleOnRN(onGone);
      };
      if (still) fade.set(withTiming(0, FADE, gone));
      else y.set(withTiming(tall.get() + UNDER, { duration: DUR.base, easing: Easing.in(Easing.quad) }, gone));
    }
  }, [open, measured, still, y, fade, tall, onGone]);
  const bottom = keyboard ? keyboard + 12 : Math.max(Math.min(insets.bottom, HOME_BAR), 12);
  const dim = useAnimatedStyle(() => ({ opacity: by.value.still ? fade.value : interpolate(y.value, [0, tall.value + UNDER], [1, 0], "clamp") }));
  const place = useAnimatedStyle(() => ({ opacity: by.value.still ? fade.value : 1, transform: [{ translateY: y.value }] }));
  const body = (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, dim]}>
        <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close" />
      </Animated.View>
      <View style={{ flex: 1 }} pointerEvents="box-none" />
      <Animated.View
        onLayout={(e) => {
          tall.set(e.nativeEvent.layout.height);
          setMeasured(true);
        }}
        style={[styles.sheet, { maxHeight: screen - insets.top - 12, paddingBottom: bottom }, place]}
        accessibilityViewIsModal
      >
        {/* What shows under it as it springs a little past its place. */}
        <View style={styles.under} pointerEvents="none" />
        <GestureDetector gesture={handle}>
        <View style={styles.handle} collapsable={false}>
          <View style={styles.grabber} />
          {title ? (
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
          ) : null}
        </View>
        </GestureDetector>
        <Pull.Provider value={pull}>{children}</Pull.Provider>
        {groups?.some((g) => g.length) ? (
          // Its rows at their own height, until there's no room for them all.
          // Pulled down from its first row, the sheet comes along.
          <GestureDetector gesture={rows}>
          <View style={styles.rows} collapsable={false}>
          <GestureDetector gesture={list}>
          <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={styles.rowsIn} bounces={false} keyboardShouldPersistTaps="handled">
            {groups
              .filter((g) => g.length)
              .map((g, i) => (
                <View key={i} style={styles.group}>
                  {g.map((a, j) => (
                    <Pressable
                      key={a.label}
                      accessibilityRole="button"
                      accessibilityState={a.on === undefined ? undefined : { selected: a.on }}
                      onPress={() => {
                        // Still in sight as it closes: a second tap isn't another pick.
                        if (!open) return;
                        haptic.tap();
                        onClose();
                        a.onPress();
                      }}
                      style={({ pressed }) => [styles.row, j > 0 && styles.rowLine, pressed && { backgroundColor: C.press }]}
                    >
                      <View style={styles.words}>
                        <Text style={[styles.label, a.destructive && { color: C.error }]}>{a.label}</Text>
                        {a.note ? <Text style={styles.note}>{a.note}</Text> : null}
                      </View>
                      {a.detail ? (
                        <Text style={styles.detail} numberOfLines={1}>
                          {a.detail}
                        </Text>
                      ) : null}
                      {a.more ? <Glyph id="right" color={C.faint} size={13} /> : null}
                      {a.on ? <Glyph id="check" color={C.accent} size={15} /> : null}
                    </Pressable>
                  ))}
                </View>
              ))}
          </Animated.ScrollView>
          </GestureDetector>
          </View>
          </GestureDetector>
        ) : null}
        {groups && (
          <Pressable onPress={onClose} accessibilityRole="button" style={({ pressed }) => [styles.group, styles.row, styles.cancel, pressed && { backgroundColor: C.press }]}>
            <Text style={[styles.label, { fontWeight: "600" }]}>Cancel</Text>
          </Pressable>
        )}
      </Animated.View>
    </>
  );
  // A window of its own has touches of its own.
  const root = <GestureHandlerRootView style={{ flex: 1 }}>{body}</GestureHandlerRootView>;
  if (above && Platform.OS === "ios") return <FullWindowOverlay>{root}</FullWindowOverlay>;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      {root}
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: C.scrim },
  sheet: {
    backgroundColor: C.panel,
    borderTopLeftRadius: R.sheet,
    borderTopRightRadius: R.sheet,
    paddingHorizontal: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  under: { position: "absolute", top: "100%", left: 0, right: 0, height: 120, backgroundColor: C.panel },
  handle: { minHeight: TAP, justifyContent: "center", paddingVertical: 10, gap: 8 },
  grabber: { alignSelf: "center", width: 38, height: 5, borderRadius: 3, backgroundColor: C.faint },
  title: { color: C.muted, fontSize: T.note, textAlign: "center", fontWeight: "600" },
  group: { backgroundColor: C.raised, borderRadius: R.card, overflow: "hidden", marginBottom: 10 },
  // Room is taken from the rows, never from Cancel.
  rows: { flexGrow: 0, flexShrink: 1 },
  rowsIn: { flexGrow: 0 },
  row: { minHeight: 52, paddingHorizontal: 16, paddingVertical: 8, gap: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  words: { flex: 1 },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  label: { color: C.text, fontSize: T.title },
  note: { color: C.faint, fontSize: T.note, lineHeight: LH.note, marginTop: 1 },
  detail: { color: C.faint, fontSize: T.label, flexShrink: 1, fontVariant: ["tabular-nums"] },
  cancel: { justifyContent: "center" },
});
