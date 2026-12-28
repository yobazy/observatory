// A time of day, turned to on wheels as iOS's own pickers are (there's no
// native one in the build): the hour, the minutes by fives, and AM or PM on
// a 12-hour clock. What it's set to is only kept with Save. To VoiceOver each
// wheel is one thing to adjust.
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Platform, StyleSheet, Text, View, type ScrollView } from "react-native";
import Animated, { interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { clock24 } from "@shared/nebula/quietStrip";
import { hhmm, minutesOf } from "@shared/nebula/pushPrefs";
import { clockOf, wheelsOf, type Wheels } from "@/lib/wheel";
import { haptic } from "@/lib/haptics";
import { C, LH, R, T } from "@/theme";
import { Button } from "./Button";
import { Sheet } from "./Sheet";

const H24 = clock24();
/** A row's height, and how many show. */
const ROW = 40;
const SHOWN = 5;

interface Props {
  open: boolean;
  title: string;
  /** As kept: "22:00". None yet: it starts at noon. */
  value: string;
  hint?: string;
  /** Red, beside Save: takes the time away. */
  onRemove?(): void;
  onSave(time: string): void;
  onClose(): void;
}

export function TimeSheet({ open, onClose, ...rest }: Props) {
  return (
    <Sheet open={open} title={rest.title} onClose={onClose}>
      {/* Its wheels start where the time is, so each opens on its own. */}
      <Body key={`${rest.title}/${rest.value}`} {...rest} onClose={onClose} />
    </Sheet>
  );
}

function Body({ value, hint, onRemove, onSave, onClose }: Omit<Props, "open">) {
  const [at, setAt] = useState<Wheels>(() => wheelsOf(minutesOf(value) ?? 12 * 60, H24));
  const now = hhmm(clockOf(at, H24));
  const set = (part: Partial<Wheels>) => setAt((was) => ({ ...was, ...part }));
  const { hours, minutes } = at;
  return (
    <View>
      <View style={styles.wheels}>
        <View style={styles.band} pointerEvents="none" />
        <Wheel label="Hour" items={hours} at={at.hour} onAt={(hour) => set({ hour })} />
        <Wheel label="Minutes" items={minutes} at={at.minute} onAt={(minute) => set({ minute })} />
        {H24 ? null : <Wheel label="AM or PM" items={HALVES} at={at.half} onAt={(half) => set({ half })} />}
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      <View style={styles.acts}>
        {onRemove ? <Button kind="plain" label="Remove" onPress={() => (haptic.tap(), onRemove(), onClose())} style={{ flex: 1 }} /> : <Button kind="plain" label="Cancel" onPress={onClose} style={{ flex: 1 }} />}
        <Button
          label="Save"
          disabled={now === value && !onRemove}
          onPress={() => {
            haptic.ok();
            if (now !== value) onSave(now);
            onClose();
          }}
          style={{ flex: 1 }}
        />
      </View>
    </View>
  );
}

const HALVES = ["AM", "PM"];

function Wheel({ label, items, at, onAt }: { label: string; items: string[]; at: number; onAt(i: number): void }) {
  const y = useSharedValue(at * ROW);
  const on = useSharedValue(at);
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const last = items.length - 1;
  const turned = useRef(at);
  const tick = (i: number) => {
    if (turned.current === i) return;
    turned.current = i;
    haptic.tap();
    onAt(i);
  };
  const onScroll = useAnimatedScrollHandler((e) => {
    y.value = e.contentOffset.y;
    const i = Math.min(last, Math.max(0, Math.round(e.contentOffset.y / ROW)));
    if (i === on.value) return;
    on.value = i;
    scheduleOnRN(tick, i);
  });
  // The web takes no contentOffset.
  useEffect(() => {
    if (Platform.OS === "web") list.current?.scrollTo({ y: at * ROW, animated: false });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const step = (by: number) => {
    const i = Math.min(last, Math.max(0, turned.current + by));
    list.current?.scrollTo({ y: i * ROW, animated: true });
    tick(i);
  };
  return (
    <View
      style={styles.wheel}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: items[at] }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(e) => step(e.nativeEvent.actionName === "increment" ? 1 : -1)}
    >
      <Animated.ScrollView
        ref={list as never}
        contentOffset={{ x: 0, y: at0(at) }}
        contentContainerStyle={styles.pad}
        showsVerticalScrollIndicator={false}
        snapToInterval={ROW}
        decelerationRate="fast"
        scrollEventThrottle={16}
        onScroll={onScroll}
        nestedScrollEnabled
      >
        {items.map((words, i) => (
          <Row key={words} words={words} i={i} y={y} />
        ))}
      </Animated.ScrollView>
    </View>
  );
}

/** Where a wheel starts: a new offset each turn would take it from the finger. */
function at0(at: number): number {
  const first = useRef(at * ROW);
  return first.current;
}

/** Tilts and fades away from the middle, as a wheel's do. */
function Row({ words, i, y }: { words: string; i: number; y: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const off = i - y.value / ROW;
    return {
      opacity: interpolate(Math.abs(off), [0, 1, 2.5], [1, 0.45, 0.12], "clamp"),
      transform: [{ perspective: 400 }, { rotateX: `${interpolate(off, [-3, 3], [54, -54], "clamp")}deg` }],
    };
  });
  return (
    <Animated.View style={[styles.row, style]}>
      <Text style={styles.words} allowFontScaling={false}>
        {words}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wheels: { flexDirection: "row", justifyContent: "center", height: ROW * SHOWN, marginVertical: 6 },
  band: { position: "absolute", left: 0, right: 0, top: ROW * ((SHOWN - 1) / 2), height: ROW, borderRadius: R.row, backgroundColor: C.raised },
  wheel: { width: 84 },
  pad: { paddingVertical: ROW * ((SHOWN - 1) / 2) },
  row: { height: ROW, alignItems: "center", justifyContent: "center" },
  words: { color: C.text, fontSize: 23, fontVariant: ["tabular-nums"] },
  hint: { color: C.muted, fontSize: T.note, lineHeight: LH.note, paddingHorizontal: 4, paddingVertical: 8 },
  acts: { flexDirection: "row", gap: 10, paddingVertical: 6 },
});
