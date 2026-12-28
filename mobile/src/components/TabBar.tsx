// The web preview's tab bar: the five tabs with drawn glyphs, outlined when
// idle and filled when on, Decisions badged with the open decisions and Home
// with what its gear says. It steps aside while the keyboard is up. The
// iPhone's is iOS's own (app/(tabs)/_layout.tsx).
import { useEffect, useRef, useState } from "react";
import { Animated, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { threadsToAnswer } from "@shared/nebula/taskStates";
import { useWaitingNow } from "@/nebula/decisions";
import { Pop } from "./Motion";
import { useSettingsCount } from "./SettingsButton";
import { native, useReduceMotion } from "@/lib/motion";
import { SPRING } from "@/lib/joy";
import { haptic } from "@/lib/haptics";
import { useKeyboardUp } from "@/lib/keyboard";
import { C, T, TAP } from "@/theme";

type TabId = "index" | "chat" | "tasks" | "decisions" | "projects";
const LABEL: Record<TabId, string> = { index: "Home", chat: "Chat", tasks: "Tasks", decisions: "Decisions", projects: "Projects" };
export const TAB_BAR_HEIGHT = 52;
/** The tab bar's height over the screen's foot, its safe area included. */
export const tabBarTop = (insetBottom: number) => TAB_BAR_HEIGHT + Math.max(insetBottom, 12);

export function TabBar({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const keyboard = useKeyboardUp();
  const decisions = useWaitingNow(); // Waiting now only (Decisions round 2)
  const badges: Partial<Record<TabId, number>> = { decisions, index: useSettingsCount() };
  const bottom = tabBarTop(insets.bottom) - TAB_BAR_HEIGHT;

  if (keyboard) return null;
  return (
    <View>
      <View style={[styles.bar, { paddingBottom: bottom }]} accessibilityRole={Platform.OS === "ios" ? "tabbar" : "tablist"}>
        {state.routes.map((route, i) => {
          const id = route.name as TabId;
          const on = i === state.index;
          const n = badges[id] ?? 0;
          const label = (descriptors[route.key]?.options.title as string | undefined) ?? LABEL[id] ?? route.name;
          const tint = on ? C.text : C.faint;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={n > 0 ? `${label}, ${id === "decisions" ? threadsToAnswer(n) : `${n} to look at in Settings`}` : label}
              accessibilityState={{ selected: on }}
              onPress={() => {
                const e = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
                if (!on && !e.defaultPrevented) {
                  haptic.tap();
                  navigateToTab(route.key);
                }
              }}
              style={({ pressed }) => [styles.tab, pressed && { opacity: 0.6 }]}
            >
              <View style={styles.icon}>
                <Pop on={on}>
                  <Glyph id={id} color={tint} on={on} />
                </Pop>
                <Badge count={n} />
              </View>
              {/* Capped, as iOS's own tab bar is, so a label or a badge is never cut off. */}
              <Text style={[styles.label, { color: tint }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** The add button settles on the same spring as its tab. A reversal
 *  starts at the current value, and Reduce Motion finishes it immediately. */
function useVisibility(visible: boolean, grow = false) {
  const still = useReduceMotion();
  const value = useRef(new Animated.Value(visible ? 1 : 0)).current;
  useEffect(() => {
    const toValue = visible ? 1 : 0;
    if (still) return value.setValue(toValue);
    const motion = grow && visible
      ? Animated.spring(value, { ...SPRING.ui, toValue, overshootClamping: true, useNativeDriver: native })
      : Animated.timing(value, { toValue, duration: visible ? 150 : 120, useNativeDriver: native });
    motion.start();
    return () => motion.stop();
  }, [value, visible, grow, still]);
  return value;
}

/** A tab's count, fading in and out rather than popping. */
function Badge({ count }: { count: number }) {
  const shown = count > 0;
  const [last, setLast] = useState(count);
  if (shown && count !== last) setLast(count);
  const fade = useVisibility(shown);
  if (!shown && !last) return null;
  return (
    <Animated.View style={[styles.badgeAt, styles.badge, { opacity: fade }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text style={styles.badgeText} maxFontSizeMultiplier={1.3}>
        {shown ? count : last}
      </Text>
    </Animated.View>
  );
}

/** The tabs' glyphs, drawn: outlined when idle, filled when on. */
function Glyph({ id, color, on }: { id: TabId; color: string; on: boolean }) {
  const line = { borderColor: color, borderWidth: 1.6 };
  const fill = on ? { backgroundColor: color } : null;
  if (id === "index")
    // A house: a square on its corner for the roof, cut off at the walls.
    return (
      <View style={{ width: 24, height: 24, alignItems: "center" }}>
        <View style={{ position: "absolute", top: 1, width: 24, height: 11, overflow: "hidden", alignItems: "center" }}>
          <View style={[{ position: "absolute", top: 3, width: 15, height: 15, borderRadius: 2, transform: [{ rotate: "45deg" }] }, line, fill]} />
        </View>
        <View style={[{ position: "absolute", top: 11, width: 16, height: 11, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 }, line, { borderTopWidth: 0 }, fill]} />
        <View style={{ position: "absolute", top: 15, width: 4, height: 6, borderRadius: 1, backgroundColor: on ? C.night : color }} />
      </View>
    );
  if (id === "chat")
    // A speech bubble, its tail one square corner (a turned one has a ragged
    // edge on iOS): the assistant's chat.
    return (
      <View style={{ width: 24, height: 24 }}>
        <View style={[styles.bubble, line, fill]} />
      </View>
    );
  if (id === "projects")
    return (
      <View style={{ width: 24, height: 24 }}>
        <View style={[styles.cardBack, line]} />
        <View style={[styles.cardFront, line, fill ?? { backgroundColor: C.night }]} />
      </View>
    );
  if (id === "tasks")
    // A list of three, the first ticked off: things under way.
    return (
      <View style={{ width: 24, height: 24, justifyContent: "center", gap: 3.5 }}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 3.5 }}>
            <View style={[{ width: 5, height: 5, borderRadius: 1.5 }, line, (on || i === 0) && { backgroundColor: color }]} />
            <View style={{ width: i === 2 ? 9 : 13, height: on ? 2.2 : 1.6, borderRadius: 1, backgroundColor: color }} />
          </View>
        ))}
      </View>
    );
  // Decisions, a card with a tick: something to decide. The tick's two strokes
  // are placed so the mark's own box sits at the card's middle (12, 12).
  return (
    <View style={{ width: 24, height: 24, alignItems: "center", justifyContent: "center" }}>
      <View style={[{ width: 19, height: 17, borderRadius: 4 }, line, fill]} />
      <View style={{ position: "absolute", left: 8.5, top: 11, width: 2, height: 5, borderRadius: 1, backgroundColor: on ? C.night : color, transform: [{ rotate: "-45deg" }] }} />
      <View style={{ position: "absolute", left: 12.5, top: 7.5, width: 2, height: 9, borderRadius: 1, backgroundColor: on ? C.night : color, transform: [{ rotate: "40deg" }] }} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    paddingTop: 6,
    paddingHorizontal: 4,
    backgroundColor: C.night,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
  },
  tab: { flex: 1, minHeight: TAP, alignItems: "center", gap: 3, paddingTop: 2 },
  icon: { width: 30, height: 26, alignItems: "center", justifyContent: "center" },
  label: { fontSize: T.tiny, fontWeight: "600" },
  // Up and right of the glyph, so its ring touches the icon's corner rather
  // than cutting a notch out of it.
  badgeAt: { position: "absolute", top: -7, left: 21 },
  // The pill is a View and the count a Text inside it: drawn on the Text
  // itself, the ring took its 1.5 pt off the line's 17, and iOS clipped the
  // digit's top and foot.
  badge: {
    backgroundColor: C.waiting,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: C.night,
  },
  badgeText: { color: C.accentInk, fontSize: T.tiny, lineHeight: 13, fontWeight: "700", textAlign: "center", includeFontPadding: false },
  bubble: { position: "absolute", left: 1, top: 3, width: 22, height: 17, borderRadius: 8, borderBottomLeftRadius: 1.5 },
  cardBack: { position: "absolute", left: 5, top: 2, width: 17, height: 14, borderRadius: 3 },
  cardFront: { position: "absolute", left: 1, top: 7, width: 17, height: 14, borderRadius: 3 },
});
