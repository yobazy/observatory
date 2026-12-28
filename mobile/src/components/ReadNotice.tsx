import { StyleSheet, Text, View } from "react-native";
import { C, LH, R, T } from "@/theme";
import { Button } from "./Button";
import { EDGE } from "@/lib/edge";

/** For lists with pull-to-refresh. Keep the machine's own explanation visible. */
export function ReadNotice({ subject, error, hint = "Pull down to try again.", title, onAgain }: { subject: string; /** In place of "Couldn't load…". */ title?: string; error?: string | null; /** What to do about it, if there's something here. */ hint?: string | null; /** Tries again. */ onAgain?(): void }) {
  return (
    <View style={styles.card} accessibilityRole={error ? "alert" : undefined}>
      <Text style={styles.title}>{error ? (title ?? `Couldn’t load ${subject}`) : `Reading ${subject}…`}</Text>
      {error ? (
        <>
          <Text style={styles.reason}>{error}</Text>
          {hint ? <Text style={styles.hint}>{hint}</Text> : null}
          {onAgain ? <Button small kind="plain" label="Try again" onPress={onAgain} style={styles.again} /> : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...EDGE, backgroundColor: C.panel, padding: 16, borderRadius: R.card, gap: 6 },
  title: { color: C.text, fontSize: T.body, lineHeight: LH.body, fontWeight: "600" },
  again: { alignSelf: "flex-start", marginTop: 6 },
  reason: { color: C.muted, fontSize: T.label, lineHeight: LH.label },
  hint: { color: C.faint, fontSize: T.small, lineHeight: LH.small },
});
