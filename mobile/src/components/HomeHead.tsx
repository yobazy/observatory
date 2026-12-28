// On Home, once after the first pairing: an offer to buzz the phone when a
// thread needs you, on every paired machine.
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useApp } from "@/nebula/store";
import { declineOffer, enablePush, shouldOffer } from "@/push/push";
import { errText } from "@/nebula/client";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { EDGE } from "@/lib/edge";
import { C, LH, R, T, TAP } from "@/theme";
import { namesOf } from "@/nebula/useAway";
import { Button } from "./Button";
import { Glyph } from "./icons";
import { Press } from "./Motion";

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
    <View style={styles.card}>
      <Text style={styles.title} numberOfLines={2} accessibilityLabel={`Know when a thread needs you. ${namesOf(want.map((h) => h.name))} can buzz this phone, with Reply in the notification.`}>
        Know when you’re needed
      </Text>
      <Button
        small
        label="Turn on"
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
      />
      <Press
        onPress={() => {
          haptic.tap();
          layoutNext();
          setOffer(false);
          void declineOffer();
        }}
        accessibilityRole="button"
        accessibilityLabel="Not now"
        style={styles.no}
      >
        <Glyph id="close" color={C.muted} size={14} />
      </Press>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...EDGE, backgroundColor: C.panel, borderRadius: R.card, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 14, paddingVertical: 4 },
  title: { flex: 1, color: C.text, fontSize: T.label, lineHeight: LH.label, fontWeight: "600" },
  no: { width: TAP, height: TAP, alignItems: "center", justifyContent: "center" },
});
