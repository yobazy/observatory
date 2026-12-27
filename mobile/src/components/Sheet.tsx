// A bottom sheet of actions, as the web phone's Sheet.tsx: a grabber, rows
// big enough for a thumb in rounded groups, anything destructive in red at
// the bottom, and Cancel. A tap above it or Cancel closes it. S82: the dim
// fades while the sheet slides up and settles, and back down on closing
// (interruptible: opened again mid-way, it turns round); under Reduce
// Motion it fades in place. Its grabber drags it, caught wherever it is, on
// its way or not: let go far enough down, or flung, it goes on down from the
// finger's speed; else it springs back up. The dim is as deep as the sheet is
// in, so it goes with it however it goes.
// Closed, it draws nothing: a list with five sheets pays for none of them
// when something comes in. Closing, it keeps what it said (the caller may
// have let go of what it was about). Taller than the screen, its rows
// scroll and Cancel stays in reach.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { FullWindowOverlay } from "react-native-screens";
import { DUR, SPRING, releaseVelocity, sheetAt, sheetGoes } from "@/lib/joy";
import { native, useAt, stillNow, useReduceMotion } from "@/lib/motion";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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
  onPress(): void;
}

/** How far past the screen's edge it goes, and starts from. */
const UNDER = 40;
/** Reduce Motion: a short fade where it would slide. */
const FADE_MS = 150;

interface SheetProps {
  open: boolean;
  title?: string;
  groups?: SheetAction[][];
  onClose(): void;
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

export function Sheet(props: SheetProps) {
  // Kept on screen while it slides away.
  const [shown, setShown] = useState(props.open);
  if (props.open && !shown) setShown(true);
  const last = useRef(props);
  if (props.open) last.current = props;
  const gone = useCallback(() => setShown(false), []);
  if (!props.open && !shown) return null;
  const { title, groups, children } = last.current;
  return <OpenSheet {...props} title={title} groups={groups} onGone={gone}>{children}</OpenSheet>;
}

function OpenSheet({ open, title, groups, onClose, onGone, children, lift = true, above = false, held = false }: SheetProps & { onGone(): void }) {
  const keyboard = useKeyboardHeight(true, lift);
  const insets = useSafeAreaInsets();
  const still = useReduceMotion();
  const { height: screen } = useWindowDimensions();
  // How far under its place it is, in points; it starts out of sight.
  const y = useRef(new Animated.Value(screen + UNDER)).current;
  // How much of it there is, for Reduce Motion, which moves nothing.
  const fade = useRef(new Animated.Value(0)).current;
  // Not known until it's laid out, and it waits below the edge till then.
  const [height, setHeight] = useState(0);
  const measured = height > 0;
  const placed = useRef(false);
  // What the finger's handlers, made once, go by now.
  const now = useRef({ open, held, onClose, onGone });
  now.current = { open, held, onClose, onGone };
  /** Let go and on its way down already: closing has nothing to add. */
  const flying = useRef(false);
  const tall = useRef(height);
  tall.current = height;
  const at = useAt(y, screen + UNDER);
  const grab = useMemo(() => {
    /** Where the sheet was when it was caught. */
    let from = 0;
    const back = (vy: number) => {
      // Reduce Motion: no spring back; it's there at once.
      if (stillNow()) y.setValue(0);
      else Animated.spring(y, { toValue: 0, velocity: releaseVelocity(vy), ...SPRING.flung, useNativeDriver: native }).start();
    };
    return PanResponder.create({
      // At the touch, so one on its way stops under the finger. Nothing on the handle takes a tap.
      onStartShouldSetPanResponder: () => now.current.open,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        y.stopAnimation();
        from = at();
      },
      onPanResponderMove: (_, g) => y.setValue(sheetAt(from + g.dy)),
      onPanResponderRelease: (_, g) => {
        // Closed by something else while the finger had it: it goes, wherever it is.
        if (now.current.open && (now.current.held || !sheetGoes(from + g.dy, g.vy, tall.current))) return back(g.vy);
        // It says it's closed as it's let go, not once it's out of sight.
        // Under Reduce Motion that's all: it fades from where the finger left it.
        if (!stillNow()) {
          flying.current = true;
          Animated.spring(y, {
            toValue: tall.current + UNDER,
            velocity: releaseVelocity(g.vy),
            ...SPRING.gesture,
            overshootClamping: true,
            // Out of sight is there.
            restDisplacementThreshold: UNDER,
            restSpeedThreshold: 1000,
            useNativeDriver: native,
          }).start(({ finished }) => {
            flying.current = false;
            if (!finished) return;
            // Whoever has it open kept it open.
            if (now.current.open) back(0);
            else now.current.onGone();
          });
        }
        if (now.current.open) now.current.onClose();
      },
      onPanResponderTerminate: () => (now.current.open ? back(0) : now.current.onGone()),
    });
  }, [y]);
  useEffect(() => {
    if (open) {
      if (!measured) return;
      flying.current = false;
      if (still) {
        y.setValue(0);
        Animated.timing(fade, { toValue: 1, duration: FADE_MS, useNativeDriver: native }).start();
      } else {
        fade.setValue(1);
        // From just under the edge; opened again half way down, from there.
        if (!placed.current) y.setValue(tall.current + UNDER);
        Animated.spring(y, { toValue: 0, ...SPRING.sheet, useNativeDriver: native }).start();
      }
      placed.current = true;
    } else if (!flying.current) {
      const out = still
        ? Animated.timing(fade, { toValue: 0, duration: FADE_MS, useNativeDriver: native })
        : Animated.timing(y, { toValue: tall.current + UNDER, duration: DUR.base, easing: Easing.in(Easing.quad), useNativeDriver: native });
      out.start(({ finished }) => finished && now.current.onGone());
    }
  }, [open, measured, still, y, fade]);
  const bottom = keyboard ? keyboard + 12 : Math.max(insets.bottom, 12);
  const dim = still ? fade : y.interpolate({ inputRange: [0, height + UNDER], outputRange: [1, 0], extrapolate: "clamp" });
  const body = (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: dim }]}>
        <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close" />
      </Animated.View>
      <View style={{ flex: 1 }} pointerEvents="box-none" />
      <Animated.View
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        style={[styles.sheet, { maxHeight: screen - insets.top - 12, paddingBottom: bottom, ...(still ? { opacity: fade } : null), transform: [{ translateY: y }] }]}
        accessibilityViewIsModal
      >
        {/* What shows under it as it springs a little past its place. */}
        <View style={styles.under} pointerEvents="none" />
        <View style={styles.handle} {...grab.panHandlers}>
          <View style={styles.grabber} />
          {title ? (
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
          ) : null}
        </View>
        {children}
        {groups?.some((g) => g.length) ? (
          // Its rows at their own height, until there's no room for them all.
          <ScrollView style={styles.rows} contentContainerStyle={styles.rowsIn} alwaysBounceVertical={false} keyboardShouldPersistTaps="handled">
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
          </ScrollView>
        ) : null}
        {groups && (
          <Pressable onPress={onClose} accessibilityRole="button" style={({ pressed }) => [styles.group, styles.row, styles.cancel, pressed && { backgroundColor: C.press }]}>
            <Text style={[styles.label, { fontWeight: "600" }]}>Cancel</Text>
          </Pressable>
        )}
      </Animated.View>
    </>
  );
  if (above && Platform.OS === "ios") return <FullWindowOverlay>{body}</FullWindowOverlay>;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      {body}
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
