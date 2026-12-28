// A slim bar at the top while a machine can't be reached, as the web
// phone's OfflineBar: it says so after a moment's grace, naming the
// machines, retries on its own, and a tap retries at once. `hosts` narrows
// it to the machines a screen is about (a thread's own); else every paired
// machine. One that removed this phone says so elsewhere.
import { memo } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { namesOf, useAway } from "@/nebula/useAway";
import { refreshHost, retryNow } from "@/nebula/client";
import { sameProps } from "@/lib/same";
import { C, R, T, TAP } from "@/theme";
import { mix } from "@/lib/colors";
import { haptic } from "@/lib/haptics";

export const OfflineBar = memo(function OfflineBar({ hosts: only, said = false, card = false }: { /** Among a page's cards, not across its top. */ card?: boolean; hosts?: string[]; /** The page has nothing else to show, and says it itself (Reaching). */ said?: boolean }) {
  const { away, noDaemon } = useAway(only);
  if (said || (!away.length && !noDaemon.length)) return null;
  const text = away.length
    ? `Can't reach ${namesOf(away.map((h) => h.name))} · Retrying`
    : `${namesOf(noDaemon.map((h) => h.name))}: its agents aren't answering`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${text}. Retry now`}
      onPress={() => {
        haptic.tap();
        for (const h of away) retryNow(h.id);
        for (const h of noDaemon) void refreshHost(h.id).catch(() => {});
      }}
      style={({ pressed }) => [styles.bar, card && styles.card, pressed && styles.held]}
    >
      <Text style={styles.text} numberOfLines={1}>
        {text}
      </Text>
    </Pressable>
  );
}, sameProps);

const styles = StyleSheet.create({
  card: { borderRadius: R.card },
  bar: { backgroundColor: mix(C.error, C.panel, 0.2), minHeight: TAP, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  held: { backgroundColor: mix(C.error, C.panel, 0.32) },
  text: { color: C.waiting, fontSize: T.note, fontWeight: "600" },
});
