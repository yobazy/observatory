import { StyleSheet, Text, View } from "react-native";
import { C, LH, R, T } from "@/theme";

/** For lists with pull-to-refresh. Keep the machine's own explanation visible. */
export function ReadNotice({ subject, error, hint = "Pull down to try again." }: { subject: string; error?: string | null; /** What to do about it, if there's something here. */ hint?: string | null }) {
  return (
    <View style={styles.card} accessibilityRole={error ? "alert" : undefined}>
      <Text style={styles.title}>{error ? `Couldn’t load ${subject}` : `Reading ${subject}…`}</Text>
      {error ? (
        <>
          <Text style={styles.reason}>{error}</Text>
          {hint ? <Text style={styles.hint}>{hint}</Text> : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: C.panel, padding: 16, borderRadius: R.card, gap: 6 },
  title: { color: C.text, fontSize: T.body, lineHeight: LH.body, fontWeight: "600" },
  reason: { color: C.muted, fontSize: T.label, lineHeight: LH.label },
  hint: { color: C.faint, fontSize: T.small, lineHeight: LH.small },
});
