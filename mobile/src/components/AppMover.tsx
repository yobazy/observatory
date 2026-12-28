// The assistant moving the app (S175, nebula/appMove.ts). AppMover keeps what
// there is to go to, and says the phone is here each time the assistant's
// machine is reached; Arrived rings the screen it went to for 3 s; PlaceButton
// is the place it would have opened, when you'd moved on by then.
import { useEffect, useMemo, useRef } from "react";
import { Animated, Pressable, StyleSheet, Text } from "react-native";
import { usePathname } from "expo-router";
import { goPlace, useArrivals, usePlaceButton } from "@/nebula/appMove";
import { keepMover, sayHere } from "@/nebula/appSaid";
import { placesWorld } from "@/nebula/appPlaces";
import { useAssistant } from "@/nebula/assistant";
import { useCopiesPolling, useTreeNames } from "@/nebula/copies";
import { useDecisions } from "@/nebula/decisions";
import { useMachines, useProjectGroups } from "@/nebula/fleet";
import { useApp } from "@/nebula/store";
import { native, useReduceMotion } from "@/lib/motion";
import { haptic } from "@/lib/haptics";
import { C, R, T, TAP } from "@/theme";

export function AppMover() {
  const { at } = useAssistant();
  const machines = useMachines();
  const groups = useProjectGroups();
  const { list, ready } = useDecisions();
  const path = usePathname();
  const hostId = at?.hostId ?? null;
  const agentId = at?.agent.id ?? null;
  const up = useApp((s) => !!hostId && s.live[hostId]?.socket === "up");
  const open = /^\/h\/[^/]+\/thread\/([^/]+)$/.exec(path)?.[1] ?? null;
  const loaded = useMemo(() => machines.filter((m) => m.world.loaded), [machines]);
  useCopiesPolling();
  const nameOf = useTreeNames();
  const world = useMemo(() => placesWorld(loaded, groups, new Set(list.map((d) => d.key)), open, nameOf), [loaded, groups, list, open, nameOf]);
  useEffect(() => {
    const waiting = ready ? list.map((d) => ({ w: d.w, project: d.project?.name ?? "", machine: loaded.length > 1 ? d.hostName : null })) : null;
    keepMover({ at: hostId && agentId ? { hostId, agentId } : null, path, world, machines: loaded, waiting });
  }, [hostId, agentId, path, world, loaded, list, ready]);
  useEffect(() => () => keepMover(null), []);
  useEffect(() => {
    if (hostId && up) sayHere(hostId);
  }, [hostId, up]);
  return null;
}

const HOLD_MS = 2_100;
const FADE_MS = 900;

export function Arrived() {
  const n = useArrivals();
  const still = useReduceMotion();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!n) return;
    v.setValue(1);
    const go = Animated.timing(v, { toValue: 0, delay: still ? HOLD_MS + FADE_MS : HOLD_MS, duration: still ? 0 : FADE_MS, useNativeDriver: native });
    go.start();
    return () => go.stop();
  }, [n, still, v]);
  return <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.ring, { opacity: v }]} />;
}

export function PlaceButton() {
  const p = usePlaceButton();
  if (!p) return null;
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        goPlace(p);
      }}
      accessibilityRole="button"
      style={({ pressed }) => [styles.button, pressed && { backgroundColor: C.raised }]}
    >
      <Text style={styles.word} numberOfLines={1}>
        Open {p.name}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  ring: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, borderWidth: 3, borderColor: C.accent },
  button: {
    alignSelf: "flex-start",
    maxWidth: "92%",
    minHeight: TAP,
    justifyContent: "center",
    marginHorizontal: 12,
    marginBottom: 6,
    paddingHorizontal: 16,
    borderRadius: R.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    backgroundColor: C.panel,
  },
  word: { color: C.text, fontSize: T.small, fontWeight: "600" },
});
