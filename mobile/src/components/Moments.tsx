// Moments of joy (S82), rare and earned: "All clear" when you've answered
// the last thing waiting on you, with a lead's pet hopping for it (at the
// top of Decisions since S83), and a welcome on Home when a machine is newly
// paired. Each is a calm card that folds away by itself after a few seconds (a tap puts it
// away sooner); the sparks and the buzz come only when Celebrations allow
// (lib/motion.ts's celebrate()), and under Reduce Motion the card simply
// appears, its pet sitting still.
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { defaultPet, type LeadPet } from "@shared/nebula/leadChat";
import { FRAMES, FRAME_W, FRAME_H, coatFor, EAR, EYE, NOSE, SHINE, type FrameName } from "@shared/vendor/pixel-pets/frames";
import { useIsFocused } from "expo-router";
import { ALL_CLEAR_GAP, CLEAR_START, DUR, SPRING, newlyPaired, stepClear } from "@/lib/joy";
import { celebrate, layoutNext, native, useCelebrations, useReduceMotion } from "@/lib/motion";
import { useApp } from "@/nebula/store";
import { Burst } from "./Motion";
import { C, R, T } from "@/theme";

type Run = { x: number; y: number; w: number; color: string };

/** A frame's pixels as runs along each row: one View a run. */
function runsOf(pet: LeadPet, frame: FrameName): Run[] {
  const c = coatFor(pet.kind, pet.coat);
  const colors: Record<string, string> = { O: c.O, D: c.D, W: c.W, S: c.S, X: c.X, K: EYE, H: SHINE, P: NOSE, E: EAR };
  const out: Run[] = [];
  FRAMES[pet.kind][frame].forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      let end = x + 1;
      while (end < row.length && row[end] === row[x]) end++;
      if (row[x] !== ".") out.push({ x, y, w: end - x, color: colors[row[x]] });
      x = end;
    }
  });
  return out;
}

/** The whole pet in one of its frames, at whole pixels. */
export const PetSprite = memo(function PetSprite({ pet, frame, px }: { pet: LeadPet; frame: FrameName; px: number }) {
  const runs = useMemo(() => runsOf(pet, frame), [pet.kind, pet.coat, frame]);
  return (
    <View style={{ width: FRAME_W * px, height: FRAME_H * px }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {runs.map((r, i) => (
        <View key={i} style={{ position: "absolute", left: r.x * px, top: r.y * px, width: r.w * px + 0.3, height: px + 0.3, backgroundColor: r.color }} />
      ))}
    </View>
  );
});

/** The pet, glad: two hops, looking up while it's in the air, then a blink
 *  now and then. Sitting still under Reduce Motion. */
function HappyPet({ pet, px }: { pet: LeadPet; px: number }) {
  const still = useReduceMotion();
  const [frame, setFrame] = useState<FrameName>("sit");
  const y = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const at = (ms: number, f: FrameName) => timers.push(setTimeout(() => setFrame(f), ms));
    const hop = () =>
      Animated.sequence([
        Animated.timing(y, { toValue: -9, duration: 170, easing: Easing.out(Easing.quad), useNativeDriver: native }),
        Animated.timing(y, { toValue: 0, duration: 150, easing: Easing.in(Easing.quad), useNativeDriver: native }),
      ]);
    Animated.sequence([Animated.delay(120), hop(), Animated.delay(60), hop()]).start();
    at(120, "lookUp");
    at(440, "sit");
    at(500, "lookUp");
    at(820, "sit");
    at(1500, "blink");
    at(1650, "sit");
    at(3600, "blink");
    at(3750, "sit");
    return () => timers.forEach(clearTimeout);
  }, [still, y]);
  return (
    <Animated.View style={{ transform: [{ translateY: y }] }}>
      <PetSprite pet={pet} frame={frame} px={px} />
    </Animated.View>
  );
}

/** A moment's card: it comes in with a small rise, sits a few seconds, then
 *  folds away. `burst` adds the sparks. */
function MomentCard({ art, title, line, burst, onDone, label }: { art: React.ReactNode; title: string; line: string; burst: boolean; onDone(): void; label: string }) {
  const still = useReduceMotion();
  const t = useRef(new Animated.Value(still ? 1 : 0)).current;
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!still) Animated.spring(t, { toValue: 1, ...SPRING.sheet, useNativeDriver: native }).start();
    const hide = setTimeout(() => {
      layoutNext(DUR.slow);
      done.current();
    }, 6_000);
    return () => clearTimeout(hide);
  }, []);
  return (
    <Animated.View
      style={{ opacity: t, transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }, { scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) }] }}
    >
      <Pressable
        onPress={() => {
          layoutNext();
          onDone();
        }}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint="Puts it away"
        accessibilityLiveRegion="polite"
        style={styles.card}
      >
        <View style={styles.art}>
          {art}
          {burst ? <Burst /> : null}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.line}>{line}</Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

/** Nothing waits on you any more. */
export function AllClear({ pet, burst, onDone }: { pet: LeadPet; burst: boolean; onDone(): void }) {
  return <MomentCard art={<HappyPet pet={pet} px={3} />} title="All clear" line="Nothing needs you. The threads carry on." burst={burst} onDone={onDone} label="All clear. Nothing needs you." />;
}

/** A machine newly paired, with the pet its name gives it. */
export function Welcome({ name, burst, onDone }: { name: string; burst: boolean; onDone(): void }) {
  return (
    <MomentCard
      art={<HappyPet pet={defaultPet(name)} px={3} />}
      title={`Paired with ${name}`}
      line="Its projects and threads are in Projects, and what it asks you is in Decisions."
      burst={burst}
      onDone={onDone}
      label={`Paired with ${name}`}
    />
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    backgroundColor: C.panel,
    borderRadius: R.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  art: { width: FRAME_W * 3, height: FRAME_H * 3, alignItems: "center", justifyContent: "flex-end" },
  title: { color: C.done, fontSize: T.title, fontWeight: "700" },
  line: { color: C.muted, fontSize: T.small, lineHeight: 19 },
});

/** All clear, decided by lib/joy.ts: when the open decisions (`needs`,
 *  across the machines `reached`) empty while you're on the Decisions tab
 *  (S83; Home's Needs you before it), or when you come back to it after
 *  answering the last one in its thread. Not with Celebrations off. */
export function AllClearMoment({ needs, reached, pet }: { needs: number; reached: string; pet: LeadPet }) {
  const focused = useIsFocused();
  const celebrations = useCelebrations();
  const clear = useRef(CLEAR_START);
  const [allClear, setAllClear] = useState<{ id: number; burst: boolean } | null>(null);
  useEffect(() => {
    const r = stepClear(clear.current, { needs, reached, focused });
    clear.current = r.state;
    if (needs > 0) setAllClear(null);
    if (r.fire && celebrations) {
      const burst = celebrate("all-clear", "all_clear", { gap: ALL_CLEAR_GAP });
      layoutNext();
      setAllClear({ id: Date.now(), burst });
    }
  }, [needs, reached, focused, celebrations]);
  if (!allClear) return null;
  return <AllClear key={allClear.id} pet={pet} burst={allClear.burst} onDone={() => setAllClear(null)} />;
}

/** Home's moment: a welcome for a machine paired since the app started,
 *  once Home is on screen. Not with Celebrations off. */
export function HomeMoments() {
  const focused = useIsFocused();
  const celebrations = useCelebrations();
  const hosts = useApp((s) => s.hosts);
  const booted = useApp((s) => s.booted);

  const seen = useRef<string[] | null>(null);
  const [owed, setOwed] = useState<{ id: string; name: string } | null>(null);
  const [welcome, setWelcome] = useState<{ id: string; name: string; burst: boolean } | null>(null);
  useEffect(() => {
    if (!booted) return;
    const ids = hosts.map((h) => h.id);
    const fresh = newlyPaired(seen.current, ids);
    seen.current = ids;
    const h = hosts.find((x) => x.id === fresh[fresh.length - 1]);
    if (h) setOwed({ id: h.id, name: h.name });
  }, [hosts, booted]);
  useEffect(() => {
    if (!owed || !focused) return;
    setOwed(null);
    if (!celebrations) return;
    const burst = celebrate(`paired:${owed.id}`, "paired", { hostId: owed.id });
    layoutNext();
    setWelcome({ ...owed, burst });
  }, [owed, focused, celebrations]);

  if (!welcome) return null;
  return <Welcome key={welcome.id} name={welcome.name} burst={welcome.burst} onDone={() => setWelcome(null)} />;
}
