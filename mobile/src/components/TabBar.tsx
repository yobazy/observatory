// The tab bar (S75), as Orca's mobile Home's (MobileHomeTabBar, MobileHomeFab):
// six tabs (Home, Chat, Tasks, Decisions, Projects, Settings; S83 put Decisions
// where Usage was, S96 put Tasks second, S97 made Home the assistant's Chat, S172 put a Home before it) with drawn glyphs (no icon library: lucide needs
// react-native-svg, a native module), outlined when idle and filled when
// on, Decisions badged with the open decisions and Settings with the
// machines not reached and an update ready; and the tab's one creating
// action floating above it, ＋: New task, Add project or a terminal on
// Tasks and Projects, none on Settings (its Machines card pairs) or Decisions (its cards' Sends are
// at the foot) or Home and Chat (their boxes are).
// Both step aside while the keyboard is up. S82: a tab's icon springs as it's
// chosen, and ＋ gives under the finger.
import { useEffect, useRef, useState } from "react";
import { Animated, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { useApp } from "@/nebula/store";
import { useWaitingNow } from "@/nebula/decisions";
import { openShellAt } from "@/nebula/shellNav";
import { toast } from "@/nebula/toast";
import { Sheet, type SheetAction } from "./Sheet";
import { Pop, Press } from "./Motion";
import { native, useReduceMotion } from "@/lib/motion";
import { SPRING } from "@/lib/joy";
import { haptic } from "@/lib/haptics";
import { useUpdateReady } from "@/lib/updater";
import { useKeyboardUp } from "@/lib/keyboard";
import { C, T, TAP } from "@/theme";

type TabId = "index" | "chat" | "tasks" | "decisions" | "projects" | "settings";
const LABEL: Record<TabId, string> = { index: "Home", chat: "Chat", tasks: "Tasks", decisions: "Decisions", projects: "Projects", settings: "Settings" };
export const TAB_BAR_HEIGHT = 52;
/** The tab bar's height over the screen's foot, its safe area included. */
export const tabBarTop = (insetBottom: number) => TAB_BAR_HEIGHT + Math.max(insetBottom, 12);
const FAB = 56;
/** ＋'s room over the tab bar. */
const FAB_LIFT = 14;
/** The top of ＋ over the screen's foot: a toast sits clear of it. */
export const fabTop = (insetBottom: number) => tabBarTop(insetBottom) + FAB_LIFT + FAB;

export function TabBar({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const live = useApp((s) => s.live);
  const hosts = useApp((s) => s.hosts);
  const keyboard = useKeyboardUp();
  const update = useUpdateReady();
  const decisions = useWaitingNow(); // Waiting now only (Decisions round 2)
  const [menu, setMenu] = useState(false);
  const active = state.routes[state.index]?.name as TabId;
  const badges: Partial<Record<TabId, number>> = {
    decisions,
    settings:
      hosts.filter((h) => {
        const st = live[h.id]?.socket;
        return st === "down" || st === "revoked";
      }).length + (update ? 1 : 0),
  };
  const bottom = tabBarTop(insets.bottom) - TAB_BAR_HEIGHT;

  const plus: SheetAction[][] = [
    [
      { label: "New task", onPress: () => router.push("/new") },
      { label: "Add project", note: "Folder, clone or new", onPress: () => router.push("/add") },
    ],
    hosts.map((h) => ({
      label: `Terminal on ${h.name}`,
      detail: live[h.id]?.socket === "up" ? undefined : "not reached",
      onPress: () => (live[h.id]?.socket === "up" ? void openShellAt({ hostId: h.id, hostName: h.name, where: "machine" }) : toast(`Can't reach ${h.name} now`)),
    })),
  ];
  // None on Settings: its Machines card has Pair a machine (calm-down round 2).
  const fab = !hosts.length || active === "settings" || active === "decisions" || active === "index" || active === "chat" ? null : { label: "New task, project or terminal", run: () => setMenu(true) };

  if (keyboard) return null;
  return (
    <View>
      <Fab visible={!!fab} label={fab?.label ?? ""} bottom={tabBarTop(insets.bottom) + FAB_LIFT} onPress={() => (haptic.press(), fab?.run())} />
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
              accessibilityLabel={n > 0 ? `${label}, ${n}` : label}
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
      <Sheet open={menu} onClose={() => setMenu(false)} groups={plus} />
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

/** The tab's creating action, bottom right above the bar; it fades and grows
 *  in when a tab has one and fades out when it hasn't. */
function Fab({ visible, label, bottom, onPress }: { visible: boolean; label: string; bottom: number; onPress(): void }) {
  const shown = useVisibility(visible, true);
  const scale = shown.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] });
  return (
    <Animated.View style={[styles.fabAt, { bottom, opacity: shown, transform: [{ scale }] }]} pointerEvents={visible ? "box-none" : "none"}>
      <Press onPress={onPress} scaleTo={0.92} accessibilityRole="button" accessibilityLabel={label} accessibilityElementsHidden={!visible} hitSlop={6} style={styles.fab}>
        <View style={styles.plusH} />
        <View style={styles.plusV} />
      </Press>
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
    // A speech bubble, its tail at the lower left: the assistant's chat.
    return (
      <View style={{ width: 24, height: 24 }}>
        <View style={[styles.bubble, line, fill]} />
        <View style={[styles.tail, { borderColor: color }, on ? { backgroundColor: color } : { backgroundColor: C.night }]} />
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
  if (id === "decisions")
    // A card with a tick: something to decide. The tick's two strokes are
    // placed so the mark's own box sits at the card's middle (12, 12).
    return (
      <View style={{ width: 24, height: 24, alignItems: "center", justifyContent: "center" }}>
        <View style={[{ width: 19, height: 17, borderRadius: 4 }, line, fill]} />
        <View style={{ position: "absolute", left: 8.5, top: 11, width: 2, height: 5, borderRadius: 1, backgroundColor: on ? C.night : color, transform: [{ rotate: "-45deg" }] }} />
        <View style={{ position: "absolute", left: 12.5, top: 7.5, width: 2, height: 9, borderRadius: 1, backgroundColor: on ? C.night : color, transform: [{ rotate: "40deg" }] }} />
      </View>
    );
  // Settings: a gear, its teeth four bars across a ring.
  return (
    <View style={{ width: 24, height: 24, alignItems: "center", justifyContent: "center" }}>
      {[0, 45, 90, 135].map((deg) => (
        <View key={deg} style={{ position: "absolute", width: 4, height: 22, borderRadius: 1.5, backgroundColor: color, transform: [{ rotate: `${deg}deg` }] }} />
      ))}
      <View style={[{ width: 16, height: 16, borderRadius: 8, backgroundColor: on ? color : C.night }, line]} />
      <View style={{ position: "absolute", width: 6, height: 6, borderRadius: 3, backgroundColor: on ? C.night : color }} />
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
  fabAt: { position: "absolute", right: 18 },
  fab: { width: FAB, height: FAB, borderRadius: FAB / 2, backgroundColor: C.accent, alignItems: "center", justifyContent: "center" },
  plusH: { position: "absolute", width: 22, height: 2.6, borderRadius: 1.3, backgroundColor: C.accentInk },
  plusV: { position: "absolute", width: 2.6, height: 22, borderRadius: 1.3, backgroundColor: C.accentInk },
  bubble: { position: "absolute", left: 1, top: 3, width: 22, height: 15, borderRadius: 7 },
  tail: { position: "absolute", left: 5, top: 15, width: 6, height: 6, borderLeftWidth: 1.6, borderBottomWidth: 1.6, transform: [{ rotate: "-20deg" }] },
  cardBack: { position: "absolute", left: 5, top: 2, width: 17, height: 14, borderRadius: 3 },
  cardFront: { position: "absolute", left: 1, top: 7, width: 17, height: 14, borderRadius: 3 },
});
