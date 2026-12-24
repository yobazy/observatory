// A slim bar at the top while a machine can't be reached, as the web
// phone's OfflineBar: it says so after a moment's grace, naming the
// machines, retries on its own, and a tap retries at once. `hosts` narrows
// it to the machines a screen is about (a thread's own); else every paired
// machine. One that removed this phone says so elsewhere.
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { useApp } from "@/nebula/store";
import { refreshHost, retryNow } from "@/nebula/client";
import { C } from "@/theme";
import { mix } from "@/lib/colors";
import { haptic } from "@/lib/haptics";

const GRACE_MS = 3_000;

/** "pc", "pc and mac", "pc, mac and air". */
export function namesOf(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function OfflineBar({ hosts: only }: { hosts?: string[] }) {
  const hosts = useApp((s) => s.hosts);
  const live = useApp((s) => s.live);
  const [, tick] = useState(0);
  const shown = only ? hosts.filter((h) => only.includes(h.id)) : hosts;
  const firstDown = Math.min(...shown.map((h) => live[h.id]?.downSince ?? Infinity));
  useEffect(() => {
    if (!Number.isFinite(firstDown)) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.max(0, firstDown + GRACE_MS - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [firstDown]);
  const away = shown.filter((h) => {
    const l = live[h.id];
    return l && l.socket !== "up" && l.socket !== "revoked" && l.downSince !== null && Date.now() - l.downSince >= GRACE_MS;
  });
  const noDaemon = shown.filter((h) => live[h.id]?.socket === "up" && live[h.id]?.world.link.state === "disconnected");
  if (!away.length && !noDaemon.length) return null;
  const text = away.length
    ? `Can't reach ${namesOf(away.map((h) => h.name))} · Retrying`
    : `${namesOf(noDaemon.map((h) => h.name))}: nebula isn't answering`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${text}. Retry now`}
      onPress={() => {
        haptic.tap();
        for (const h of away) retryNow(h.id);
        for (const h of noDaemon) void refreshHost(h.id).catch(() => {});
      }}
      style={styles.bar}
    >
      <Text style={styles.text} numberOfLines={1}>
        {text}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: mix(C.error, C.panel, 0.2), paddingVertical: 7, paddingHorizontal: 14, alignItems: "center" },
  text: { color: C.waiting, fontSize: 13, fontWeight: "600" },
});
