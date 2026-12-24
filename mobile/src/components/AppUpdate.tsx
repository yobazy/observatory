// Settings › App (S72, S75): the app's version, then Check for updates with
// where it got to beside it ("Looking…", "Up to date"), or Restart to
// update once one has downloaded. Calm-down round 1: what's running (the
// update's id and date, or the installed build), the runtime version and
// the whole of the last look are under Version, a tap away. Builds without
// updates show the version alone. Rows for the App group's card.
import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { useUpdates } from "expo-updates";
import * as Application from "expo-application";
import { describeProgress, describeRunning, progressWord } from "@/lib/appUpdate";
import { checkForUpdate, restartIntoUpdate, updatesOn } from "@/lib/updater";
import { haptic } from "@/lib/haptics";
import { IconLine, IconRow } from "./SettingRows";
import { TINT } from "./icons";
import { C, LH, T } from "@/theme";

export function AppUpdate() {
  const version = Application.nativeApplicationVersion;
  const build = Application.nativeBuildVersion;
  const [open, setOpen] = useState(false);
  const words = version ? `${version}${build ? ` (${build})` : ""}` : "Development build";
  return (
    <>
      <IconRow
        icon="phone"
        tint={TINT.grey}
        label="Version"
        value={words}
        onPress={updatesOn ? () => setOpen((o) => !o) : undefined}
        right={updatesOn ? <Text style={styles.chev}>{open ? "⌃" : "⌄"}</Text> : undefined}
        a11y={`Version ${words}. ${open ? "Hide" : "Show"} what's running`}
      />
      {updatesOn && open ? <Running /> : null}
      {updatesOn ? (
        <>
          <IconLine />
          <UpdateRow />
        </>
      ) : null}
    </>
  );
}

/** What's running and the whole of the last look, under Version. */
function Running() {
  const u = useUpdates();
  const progress = describeProgress(u);
  return (
    <Text style={styles.detail} selectable>
      {describeRunning(u.currentlyRunning)}
      {progress ? `\n${progress}` : ""}
    </Text>
  );
}

function UpdateRow() {
  const u = useUpdates();
  const ready = u.isUpdatePending;
  const busy = u.isChecking || u.isDownloading || u.isRestarting;
  return (
    <IconRow
      icon="update"
      tint={TINT.blue}
      label={ready ? "Restart to update" : "Check for updates"}
      tone={C.accent}
      value={progressWord(u) || null}
      disabled={busy}
      onPress={() => {
        haptic.press();
        void (ready ? restartIntoUpdate() : checkForUpdate(true));
      }}
      right={<></>}
    />
  );
}

const styles = StyleSheet.create({
  chev: { color: C.faint, fontSize: T.label, width: 14, textAlign: "center" },
  detail: { color: C.faint, fontSize: T.note, lineHeight: LH.note, paddingLeft: 57, paddingRight: 16, paddingBottom: 12, marginTop: -2 },
});
