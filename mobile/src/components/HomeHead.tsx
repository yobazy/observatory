// On Home, once after the first pairing: an offer to buzz the phone when a
// thread needs you, on every paired machine.
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useApp } from "@/nebula/store";
import { declineOffer, enablePush, shouldOffer } from "@/push/push";
import { errText } from "@/nebula/client";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { C, R } from "@/theme";
import { namesOf } from "./OfflineBar";

export function PushOffer() {
  const hosts = useApp((s) => s.hosts);
  const [offer, setOffer] = useState(false);
  const want = hosts.filter((h) => !!h.token && !h.push);
  const host = want[0];
  const paired = !!host;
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
      <Text style={styles.cardBody}>{namesOf(want.map((h) => h.name))} can buzz this phone when an agent waits on you, with Reply right in the notification.</Text>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptic.press();
            setOffer(false);
            void (async () => {
              // One permission, then each machine that can send.
              let said = "";
              for (const h of want) said = await enablePush(h).catch((e) => errText(e));
              toast(want.length > 1 ? `${namesOf(want.map((h) => h.name))} will buzz this phone when a thread needs you.` : said);
            })();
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
  card: { backgroundColor: C.panel, borderRadius: R.card, padding: 14, gap: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  cardTitle: { color: C.text, fontSize: 16, fontWeight: "700" },
  cardBody: { color: C.muted, fontSize: 14, lineHeight: 19 },
  row: { flexDirection: "row", gap: 8, marginTop: 6 },
  btn: { borderRadius: R.pill, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: C.raised },
  on: { backgroundColor: C.accent },
  btnText: { color: C.text, fontSize: 15, fontWeight: "600" },
});
