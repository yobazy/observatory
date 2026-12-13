// Settings › App (S72, S75): the app's version, then Update ready · Restart
// when an update has downloaded, else Check for updates and how the last
// look went; under it, what's running (the update's id and date, or the
// installed build) and the build's runtime version. Builds without updates
// show the version alone.
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useUpdates } from "expo-updates";
import * as Application from "expo-application";
import { describeProgress, describeRunning } from "@/lib/appUpdate";
import { checkForUpdate, restartIntoUpdate, updatesOn } from "@/lib/updater";
import { haptic } from "@/lib/haptics";
import { C, R } from "@/theme";

export function AppUpdate() {
  const version = Application.nativeApplicationVersion;
  const build = Application.nativeBuildVersion;
  return (
    <View style={{ gap: 10 }}>
      <View style={[styles.group, styles.row, styles.split]}>
        <Text style={styles.plain}>Version</Text>
        <Text style={styles.value}>{version ? `${version}${build ? ` (${build})` : ""}` : "Development build"}</Text>
      </View>
      {updatesOn ? <UpdateRow /> : null}
    </View>
  );
}

function UpdateRow() {
  const u = useUpdates();
  const ready = u.isUpdatePending;
  const busy = u.isChecking || u.isDownloading || u.isRestarting;
  const progress = describeProgress(u);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => {
          haptic.press();
          void (ready ? restartIntoUpdate() : checkForUpdate(true));
        }}
        style={({ pressed }) => [styles.group, styles.row, pressed && { backgroundColor: C.press }]}
      >
        <Text style={[styles.label, ready && styles.ready, busy && { opacity: 0.5 }]}>{ready ? "Update ready · Restart" : "Check for updates"}</Text>
      </Pressable>
      {!ready && progress ? <Text style={styles.hint}>{progress}</Text> : null}
      <Text style={styles.hint}>{describeRunning(u.currentlyRunning)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  row: { minHeight: 52, justifyContent: "center", paddingHorizontal: 16 },
  label: { color: C.accent, fontSize: 17 },
  split: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  plain: { color: C.text, fontSize: 17 },
  value: { color: C.muted, fontSize: 15 },
  ready: { fontWeight: "700" },
  hint: { color: C.faint, fontSize: 13, marginTop: 8, paddingHorizontal: 4 },
});
