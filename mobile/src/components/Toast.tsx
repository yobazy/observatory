// S82: the toast rises in and fades out rather than popping, keeping its
// words while it goes; it simply shows and goes under Reduce Motion. A sent
// reply's is green. One with an action is a button: "Started agent-3 · Open",
// the whole pill tappable and at least TAP tall (round 3). It sits clear of
// the tab bar (and of a thread's reply box, lower than that), and of the keyboard.
// iOS doesn't read out a live region, so VoiceOver is told each toast as
// it comes, its action named (round 3 review), queued after what it's
// saying so it doesn't cut it off (final review). Pulled down, it goes.
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { GestureDetector, GestureHandlerRootView, usePanGesture } from "react-native-gesture-handler";
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { FullWindowOverlay } from "react-native-screens";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { dismissToast, queuedSpeaker, setScreenReader, setSpeaker, spoken, useToast, type ToastAction } from "@/nebula/toast";
import { DUR, SPRING } from "@/lib/joy";
import { native, useReduceMotion } from "@/lib/motion";
import { haptic } from "@/lib/haptics";
import { useFootRoom } from "@/nebula/footRoom";
import { useKeyboardHeight } from "@/lib/keyboard";
import { C, R, T, TAP } from "@/theme";
import { tabBarTop } from "./TabBar";

/** Room between the tab bar and the toast. */
const GAP = 12;
/** A reply box on the keyboard, on a screen that doesn't say how tall its foot is. */
const REPLY_BOX = 60;
/** A screen's bar, for a toast under it. */
const HEADER = 56;

/** To VoiceOver, after the tapped control it's reading back. */
const say = queuedSpeaker(AccessibilityInfo);

export function Toast() {
  const t = useToast();
  const insets = useSafeAreaInsets();
  const still = useReduceMotion();
  const [text, setText] = useState<string | null>(t?.text ?? null);
  const [ok, setOk] = useState(false);
  const [action, setAction] = useState<ToastAction | undefined>(undefined);
  /** How far down a finger has it. */
  const pull = useSharedValue(0);
  const drag = usePanGesture({
    activeOffsetY: [-8, 8],
    onUpdate: (e) => {
      "worklet";
      pull.value = e.translationY > 0 ? e.translationY : e.translationY * 0.2;
    },
    onDeactivate: (e) => {
      "worklet";
      if (!e.canceled && (pull.value > 24 || e.velocityY > 400)) scheduleOnRN(dismissToast);
      else pull.value = withSpring(0, SPRING.gesture);
    },
  });
  const pulled = useAnimatedStyle(() => ({ transform: [{ translateY: pull.value }] }));
  const v = useRef(new Animated.Value(t ? 1 : 0)).current;
  // An action toast stays longer with a screen reader on (toast.ts).
  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled?.().then(setScreenReader, () => {});
    const sub = AccessibilityInfo.addEventListener?.("screenReaderChanged", setScreenReader);
    // accessibilityLiveRegion is Android's; VoiceOver hears announcements.
    if (Platform.OS === "ios") setSpeaker(say);
    return () => {
      sub?.remove();
      setSpeaker(null);
    };
  }, []);
  useEffect(() => {
    if (t && Platform.OS === "ios") say(spoken(t));
  }, [t]);
  useEffect(() => {
    if (t) {
      pull.set(0);
      setText(t.text);
      setOk(!!t.ok);
      setAction(t.action);
      v.setValue(0);
      if (still) return Animated.timing(v, { toValue: 1, duration: DUR.quick, useNativeDriver: native }).start();
      Animated.spring(v, { toValue: 1, ...SPRING.sheet, useNativeDriver: native }).start();
    } else {
      Animated.timing(v, { toValue: 0, duration: DUR.quick, easing: Easing.in(Easing.quad), useNativeDriver: native }).start(({ finished }) => finished && setText(null));
    }
  }, [t, still, v, pull]);
  const keyboard = useKeyboardHeight();
  const foot = useFootRoom();
  const { height: screen } = useWindowDimensions();
  if (!text) return null;
  const pill = (
    <Animated.View
      pointerEvents={action && t ? "box-none" : "none"}
      style={[styles.in, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [still ? 0 : 14, 0] }) }] }]}
      accessibilityLiveRegion="polite"
    >
      {action ? (
        <GestureDetector gesture={drag}>
        <Reanimated.View style={pulled}>
        <Pressable
          onPress={() => {
            haptic.tap();
            dismissToast();
            action.run();
          }}
          accessibilityRole="button"
          accessibilityLabel={spoken({ text, action })}
          style={({ pressed }) => [styles.pill, styles.withAction, pressed && styles.pressed]}
        >
          <Text style={[styles.text, styles.grow]}>{text}</Text>
          <Text style={styles.action}>{action.label}</Text>
        </Pressable>
        </Reanimated.View>
        </GestureDetector>
      ) : (
        <View style={[styles.pill, ok && styles.ok]}>
          <Text style={[styles.text, ok && styles.okText]}>{text}</Text>
        </View>
      )}
    </Animated.View>
  );
  // Clear of the reply box, or the tab bar, and of the keyboard under either.
  const under = (keyboard ?? 0) + (foot ?? (keyboard ? REPLY_BOX : tabBarTop(insets.bottom)));
  // Over a panel as tall as that there's only what it asks about: the toast goes to the top.
  const wrap = [styles.wrap, under > screen * 0.62 ? { top: insets.top + HEADER } : { bottom: under + GAP }];
  if (Platform.OS !== "ios") return <View style={wrap} pointerEvents="box-none">{pill}</View>;
  // Over New task and the other screens iOS puts above the app's own. It's
  // only as big as the toast, so a touch beside it goes through.
  return (
    <FullWindowOverlay>
      <GestureHandlerRootView style={wrap} pointerEvents={action && t ? "box-none" : "none"}>
        {pill}
      </GestureHandlerRootView>
    </FullWindowOverlay>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 16, right: 16 },
  in: { alignItems: "center" },
  pill: {
    backgroundColor: C.raised,
    borderRadius: R.pill,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  withAction: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: TAP, paddingRight: 18 },
  pressed: { backgroundColor: C.press },
  grow: { flexShrink: 1 },
  text: { color: C.text, fontSize: T.small, fontWeight: "500" },
  action: { color: C.accent, fontSize: T.label, fontWeight: "700" },
  ok: { backgroundColor: C.done, borderColor: C.done },
  okText: { color: C.accentInk, fontSize: T.label, fontWeight: "800" },
});
