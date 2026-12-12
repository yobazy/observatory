// Under the home's large title: which machine this is and whether it's
// reached (a tap lists the machines), and, once after the first pairing, an
// offer to buzz the phone when a thread needs you.
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { useApp } from "@/nebula/store";
import { declineOffer, enablePush, shouldOffer } from "@/push/push";
import { errText } from "@/nebula/client";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { C, R } from "@/theme";

export function MachineLine() {
  const host = useApp((s) => s.host);
  const socket = useApp((s) => s.socket);
  const link = useApp((s) => s.world.link.state);
  const many = useApp((s) => s.hosts.length > 1);
  const [color, word] =
    socket !== "up" ? (socket === "connecting" ? [C.amber, "Connecting"] : [C.error, "Can't reach it"]) : link === "connected" ? [C.done, "Connected"] : [C.amber, "nebula isn't answering"];
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        router.push("/hosts");
      }}
      accessibilityRole="button"
      accessibilityLabel={`Machines. Now ${host?.name ?? "none"}, ${word}`}
      style={({ pressed }) => [styles.machine, pressed && { opacity: 0.7 }]}
      hitSlop={6}
    >
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={styles.name} numberOfLines={1}>
        {host?.name ?? "No machine"}
      </Text>
      <Text style={styles.word} numberOfLines={1}>
        {word}
      </Text>
      <Text style={styles.chev}>{many ? "⌄" : "›"}</Text>
    </Pressable>
  );
}

export function PushOffer() {
  const host = useApp((s) => s.host);
  const [offer, setOffer] = useState(false);
  const paired = !!host?.token && !host.push;
  useEffect(() => {
    let live = true;
    if (paired) void shouldOffer().then((o) => live && setOffer(o));
    else setOffer(false);
    return () => {
      live = false;
    };
  }, [paired]);
  if (!offer || !host) return null;
  return (
    <View style={styles.card} accessibilityRole="summary">
      <Text style={styles.cardTitle}>Know when a thread needs you</Text>
      <Text style={styles.cardBody}>{host.name} can buzz this phone when an agent waits on you, with Reply right in the notification.</Text>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptic.press();
            setOffer(false);
            void enablePush(host).then(toast, (e) => toast(errText(e)));
          }}
          style={[styles.btn, styles.on]}
        >
          <Text style={[styles.btnText, { color: C.accentInk }]}>Turn on</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setOffer(false);
            void declineOffer();
          }}
          style={styles.btn}
        >
          <Text style={styles.btnText}>Not now</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  machine: { flexDirection: "row", alignItems: "center", gap: 7, alignSelf: "flex-start", paddingHorizontal: 4, paddingVertical: 2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  name: { color: C.text, fontSize: 15, fontWeight: "600", maxWidth: 180 },
  word: { color: C.faint, fontSize: 14, flexShrink: 1 },
  chev: { color: C.faint, fontSize: 15 },
  card: { backgroundColor: C.panel, borderRadius: R.card, padding: 14, gap: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  cardTitle: { color: C.text, fontSize: 16, fontWeight: "700" },
  cardBody: { color: C.muted, fontSize: 14, lineHeight: 19 },
  row: { flexDirection: "row", gap: 8, marginTop: 6 },
  btn: { borderRadius: R.pill, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: C.raised },
  on: { backgroundColor: C.accent },
  btnText: { color: C.text, fontSize: 15, fontWeight: "600" },
});
