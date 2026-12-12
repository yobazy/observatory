// A slim bar at the top while the machine can't be reached, as the web
// phone's OfflineBar: it says so after a moment's grace, retries on its own,
// and a tap retries at once.
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { useApp } from "@/nebula/store";
import { retryNow } from "@/nebula/client";
import { C } from "@/theme";
import { haptic } from "@/lib/haptics";

const GRACE_MS = 3_000;

export function OfflineBar() {
  const socket = useApp((s) => s.socket);
  const downSince = useApp((s) => s.downSince);
  const link = useApp((s) => s.world.link);
  const name = useApp((s) => s.host?.name ?? "the machine");
  const [, tick] = useState(0);
  useEffect(() => {
    if (!downSince) return;
    const t = setTimeout(() => tick((n) => n + 1), GRACE_MS);
    return () => clearTimeout(t);
  }, [downSince]);
  if (socket === "revoked") return null;
  const away = socket !== "up" && downSince !== null && Date.now() - downSince >= GRACE_MS;
  const noDaemon = socket === "up" && link.state === "disconnected";
  if (!away && !noDaemon) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={away ? `Can't reach ${name}. Retry now` : "nebula isn't running"}
      onPress={() => {
        haptic.tap();
        retryNow();
      }}
      style={styles.bar}
    >
      <Text style={styles.text} numberOfLines={1}>
        {away ? `Can't reach ${name} · Retrying` : `${name}: nebula isn't answering`}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: "#3a2430", paddingVertical: 7, paddingHorizontal: 14, alignItems: "center" },
  text: { color: C.waiting, fontSize: 13, fontWeight: "600" },
});
