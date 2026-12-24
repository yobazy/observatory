// A bottom sheet of actions, as the web phone's Sheet.tsx: a grabber, rows
// big enough for a thumb in rounded groups, anything destructive in red at
// the bottom, and Cancel. A tap above it or Cancel closes it. S82: the dim
// fades while the sheet slides up and settles, and back down on closing
// (interruptible: opened again mid-way, it turns round); under Reduce
// Motion it fades in place. Its grabber drags it: let go far enough down, or flung, it
// goes on down from the finger's speed; else it springs back up.
// Closed, it draws nothing: a list with five sheets pays for none of them
// when something comes in. Closing, it keeps what it said (the caller may
// have let go of what it was about). Taller than the screen, its rows
// scroll and Cancel stays in reach.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { FullWindowOverlay } from "react-native-screens";
import { DUR, SPRING, releaseVelocity } from "@/lib/joy";
import { native, stillNow, useReduceMotion } from "@/lib/motion";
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
  const up = useKeyboardHeight();
  const keyboard = lift ? up : 0;
  const insets = useSafeAreaInsets();
  const still = useReduceMotion();
  const { height: screen } = useWindowDimensions();
  // 1 in place, 0 below the edge, where it starts.
  const t = useRef(new Animated.Value(0)).current;
  // Not known until it's laid out, and it waits below the edge till then.
  const [height, setHeight] = useState(0);
  const measured = height > 0;
  // The finger's drag, on top of where the sheet is.
  const drag = useRef(new Animated.Value(0)).current;
  const close = useRef(onClose);
  close.current = onClose;
  const stays = useRef(held);
  stays.current = held;
  const tall = useRef(height);
  tall.current = height;
  const grab = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
        onStartShouldSetPanResponder: () => false,
        // Down 1:1; up it gives a little and no more.
        onPanResponderMove: (_, g) => drag.setValue(g.dy > 0 ? g.dy : g.dy * 0.2),
        onPanResponderRelease: (_, g) => {
          const away = !stays.current && (g.dy > tall.current * 0.3 || g.vy > 0.6);
          // Reduce Motion: no fling down or spring back; it closes, or is back, at once.
          if (stillNow()) {
            // Closing, it fades from where the finger left it.
            if (away) close.current();
            else drag.setValue(0);
            return;
          }
          Animated.spring(drag, {
            toValue: away ? tall.current + 40 : 0,
            velocity: releaseVelocity(g.vy),
            ...(away ? SPRING.gesture : SPRING.flung),
            overshootClamping: away,
            useNativeDriver: native,
          }).start(({ finished }) => finished && away && close.current());
        },
        onPanResponderTerminate: () => {
          if (stillNow()) drag.setValue(0);
          else Animated.spring(drag, { toValue: 0, ...SPRING.gesture, useNativeDriver: native }).start();
        },
      }),
    [drag],
  );
  useEffect(() => {
    if (open) {
      if (!measured) return;
      drag.setValue(0);
      if (still) Animated.timing(t, { toValue: 1, duration: FADE_MS, useNativeDriver: native }).start();
      else Animated.spring(t, { toValue: 1, ...SPRING.sheet, useNativeDriver: native }).start();
    } else {
      Animated.timing(t, { toValue: 0, duration: still ? FADE_MS : DUR.base, easing: Easing.in(Easing.quad), useNativeDriver: native }).start(({ finished }) => finished && onGone());
    }
  }, [open, measured, still, t, drag, onGone]);
  const bottom = keyboard ? keyboard + 12 : Math.max(insets.bottom, 12);
  const y = t.interpolate({ inputRange: [0, 1], outputRange: [(height || screen) + 40, 0] });
  const body = (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: t }]}>
        <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close" />
      </Animated.View>
      <View style={{ flex: 1 }} pointerEvents="box-none" />
      <Animated.View
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        style={[styles.sheet, { maxHeight: screen - insets.top - 12, paddingBottom: bottom, ...(still ? { opacity: t } : null), transform: [{ translateY: still ? drag : Animated.add(y, drag) }] }]}
        accessibilityViewIsModal
      >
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
