// A whole screen's worth of nothing, with the one thing to do about it.
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { C, R } from "@/theme";
import { haptic } from "@/lib/haptics";
import { REVOKED_REASON } from "@/api/socket";

export function Empty({ title, body, action, onAction }: { title: string; body: string; action?: string; onAction?(): void }) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.body}>{body}</Text>
      {action && onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptic.press();
            onAction();
          }}
          style={({ pressed }) => [styles.btn, pressed && { opacity: 0.8 }]}
        >
          <Text style={styles.btnText}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** The current machine refused this phone's token. */
export function Unpaired() {
  return <Empty title="Pair again" body={REVOKED_REASON} action="Pair" onAction={() => router.push("/pair")} />;
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 12 },
  title: { color: C.text, fontSize: 22, fontWeight: "700" },
  body: { color: C.muted, fontSize: 16, lineHeight: 22, textAlign: "center", maxWidth: 320 },
  btn: { marginTop: 8, backgroundColor: C.accent, borderRadius: R.pill, paddingHorizontal: 26, paddingVertical: 12 },
  btnText: { color: C.accentInk, fontSize: 17, fontWeight: "700" },
});
