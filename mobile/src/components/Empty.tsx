// A whole screen's worth of nothing, with the one thing to do about it:
// a glyph, a few words and the button (calm-down round 1).
import { StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { C, LH, T } from "@/theme";
import { haptic } from "@/lib/haptics";
import { Button } from "./Button";
import { Glyph, type GlyphId } from "./icons";

export function Empty({ glyph = "machine", title, body, action, onAction }: { glyph?: GlyphId; title: string; body: string; action?: string; onAction?(): void }) {
  return (
    <View style={styles.wrap}>
      <View style={styles.disc}>
        <Glyph id={glyph} color={C.muted} size={30} bg={C.panel} />
      </View>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.body}>{body}</Text>
      {action && onAction ? (
        <Button
          label={action}
          onPress={() => {
            haptic.press();
            onAction();
          }}
          style={styles.btn}
        />
      ) : null}
    </View>
  );
}

/** The current machine refused this phone's token. */
export function Unpaired() {
  return <Empty glyph="machine" title="Pair again" body="It was removed from your machines. A new code from one brings your threads back." action="Pair" onAction={() => router.push("/pair")} />;
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 10 },
  disc: { width: 64, height: 64, borderRadius: 32, backgroundColor: C.panel, alignItems: "center", justifyContent: "center", marginBottom: 6 },
  title: { color: C.text, fontSize: T.heading, lineHeight: LH.heading, fontWeight: "700" },
  body: { color: C.muted, fontSize: T.label, lineHeight: LH.label, textAlign: "center", maxWidth: 300 },
  btn: { marginTop: 8 },
});
