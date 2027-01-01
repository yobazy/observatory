// Report a bug (bugReport.ts): a screenshot taken while the app is open
// opens this sheet with the app's own view of that moment, a comment box,
// Send and Dismiss; Settings › Report a bug opens it without a picture. Send
// files a new thread in the observatory project on the last machine used,
// else the first reached, and its toast opens it. Screenshots are noticed on
// iOS and Android 14 on (expo-screen-capture); the picture is the app's own
// window (react-native-view-shot), so no photo access is asked for.
import { useEffect, useRef, useState } from "react";
import { Image, Keyboard, Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { router, useGlobalSearchParams, usePathname, useSegments } from "expo-router";
import * as ScreenCapture from "expo-screen-capture";
import * as Updates from "expo-updates";
import * as Application from "expo-application";
import { captureScreen } from "react-native-view-shot";
import { bugTarget, closeBugReport, openBugReport, sendBugReport, ShotError, useBugDraft, type BugMeta, type Leftover } from "@/nebula/bugReport";
import { conn, errText, whenReady } from "@/nebula/client";
import { getApp, liveOf } from "@/nebula/store";
import { useProjectGroups } from "@/nebula/fleet";
import { threadHref } from "@/nebula/routes";
import { StartError } from "@/nebula/startTask";
import { toast } from "@/nebula/toast";
import { uploadFile } from "@/nebula/uploader";
import { newWorktree } from "@/nebula/worktrees";
import { screenOf, threadOn } from "@/metrics/screens";
import { describeRunning } from "@/lib/appUpdate";
import { updatesOn } from "@/lib/updater";
import { haptic } from "@/lib/haptics";
import { startOn, onWords, type Hand } from "@shared/nebula/startOn";
import { KIND_LABEL } from "@shared/nebula/harnesses";
import { useAgents } from "@/nebula/models";
import { StartOnOptions } from "./StartOnSheet";
import { PickGroup, PickRow } from "./PickRow";
import { Sheet, SheetScroll } from "./Sheet";
import { C, LH, R, T } from "@/theme";
import { Button } from "@/components/Button";

/** iOS, and Android 14 (API 34) on, say when a screenshot is taken. */
const noticesScreenshots = Platform.OS === "ios" || (Platform.OS === "android" && Number(Platform.Version) >= 34);

type Where = { segments: readonly string[]; path: string; params: Record<string, unknown> };

/** Where you are and what's running, now. */
function metaFor(w: Where): BugMeta {
  const screen = screenOf(w.segments, { kind: typeof w.params.kind === "string" ? w.params.kind : null });
  const on = threadOn(screen, w.params);
  let thread: string | null = null;
  if (on) {
    const host = getApp().hosts.find((h) => h.id === on.hostId);
    const agent = liveOf(getApp(), on.hostId).world.agents[on.id];
    thread = `${agent?.name ?? "a thread"} on ${host?.name ?? on.hostId} (${on.id})`;
  }
  const version = Application.nativeApplicationVersion;
  const build = Application.nativeBuildVersion;
  return {
    screen,
    path: w.path,
    thread,
    version: version ? `${version}${build ? ` (${build})` : ""}` : "Development build",
    running: updatesOn ? describeRunning({ updateId: Updates.updateId, createdAt: Updates.createdAt, isEmbeddedLaunch: Updates.isEmbeddedLaunch, runtimeVersion: Updates.runtimeVersion }) : null,
    platform: `${Platform.OS} ${Platform.Version}`,
    at: new Date(),
  };
}

/** Where you are, kept current, for the screenshot listener and Settings' row. */
let whereNow: Where = { segments: [], path: "/", params: {} };

/** Settings › Report a bug: the sheet without a picture. */
export const reportBug = () => openBugReport({ shot: null, meta: metaFor(whereNow) });

/** The sheet, and the screenshot listener that opens it. Once, in the root layout. */
export function BugReport() {
  const segments = useSegments();
  const path = usePathname();
  const params = useGlobalSearchParams();
  whereNow = { segments, path, params };

  useEffect(() => {
    if (!noticesScreenshots) return;
    const sub = ScreenCapture.addScreenshotListener(() => {
      const meta = metaFor(whereNow);
      // The app's own window, as it is now: what the screenshot shows.
      captureScreen({ format: "jpg", quality: 0.85, result: "tmpfile" }).then(
        (shot) => openBugReport({ shot, meta }),
        () => openBugReport({ shot: null, meta }),
      );
    });
    return () => sub.remove();
  }, []);

  return <BugSheet />;
}

function BugSheet() {
  const draft = useBugDraft();
  const groups = useProjectGroups();
  const lastHost = getApp().lastHost;
  const to = bugTarget(groups, lastHost);
  const agents = useAgents(to?.hostId, !!draft);
  const [hand, setHand] = useState<Hand>({});
  const [picking, setPicking] = useState(false);
  const on = startOn({ hand, said: null, usual: undefined, ...agents });
  const words = on.kind ? onWords(on, agents.models(on.kind)) : "";
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // What a try that failed left on the machine, so a retry doesn't make it twice.
  const left = useRef<{ hostId: string } & Leftover>({ hostId: "" });
  // Each report starts empty; the last one's words stay while it slides away.
  const opened = draft?.meta.at.getTime();
  useEffect(() => {
    if (!opened) return;
    setPicking(false);
    setHand({});
    setComment("");
    setError("");
    left.current = { hostId: "" };
  }, [opened]);

  const send = async () => {
    if (!draft || !to || busy) return;
    setBusy(true);
    setError("");
    haptic.press();
    if (left.current.hostId !== to.hostId) left.current = { hostId: to.hostId };
    try {
      const filed = await sendBugReport(
        { comment, shot: draft.shot, meta: draft.meta, run: on.kind ? { kind: on.kind, picked: on.picked } : undefined },
        to,
        {
          whenReady: (id) => whenReady(id),
          read: (cmd, args) => conn(to.hostId).invoke(cmd, args),
          newWorktree: (project, branch, base) => newWorktree(to.hostId, project, branch, base),
          request: (variant, body) => conn(to.hostId).request(variant, body),
          namesIn: (w) =>
            Object.values(liveOf(getApp(), to.hostId).world.agents)
              .filter((a) => a.worktree_id === w)
              .map((a) => a.name),
          upload: async (hostId, uri, name) => {
            const path = await uploadFile(hostId, uri, name);
            left.current.imagePath = path;
            return path;
          },
          worktrees: () => Object.values(liveOf(getApp(), to.hostId).world.worktrees),
        },
        left.current,
      );
      haptic.ok();
      closeBugReport();
      toast(`Filed ${filed.name} in ${to.name} on ${to.hostName}`, 6_000, true, { label: "Open", run: () => router.push(threadHref(filed.hostId, filed.thread)) });
    } catch (e) {
      haptic.warn();
      if (e instanceof StartError && e.worktree) left.current.worktree = e.worktree;
      setError(e instanceof ShotError ? e.message : errText(e));
    } finally {
      setBusy(false);
    }
  };

  if (picking && draft) {
    return (
      <Sheet open above title="Start on" lift={false} onClose={() => setPicking(false)}>
        <StartOnOptions on={on} models={agents.models} kinds={agents.kinds} hand={hand} onHand={setHand} onClose={() => setPicking(false)} />
      </Sheet>
    );
  }

  const chooseModel = () => {
    Keyboard.dismiss();
    setPicking(true);
  };
  const where = to ? `A new thread in ${to.name} on ${to.hostName}` : "No machine with the observatory project is reached.";
  return (
    <Sheet open={!!draft} title="Report a bug" above held={busy} onClose={() => !busy && closeBugReport()}>
      <SheetScroll style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled">
        {draft?.shot ? <Image source={{ uri: draft.shot }} style={styles.shot} resizeMode="contain" accessibilityLabel="The screenshot" /> : null}
        <TextInput
          selectionColor={C.accent}
          style={styles.box}
          value={comment}
          onChangeText={setComment}
          placeholder="What went wrong?"
          placeholderTextColor={C.faint}
          multiline
          autoFocus={!draft?.shot && !comment}
          editable={!busy}
          accessibilityLabel="What went wrong"
        />
        {on.kind ? (
          <View style={{ marginTop: 10 }}>
            <PickGroup>
              <PickRow first label={KIND_LABEL[on.kind]} value={on.launch.model ? words : words.replace(KIND_LABEL[on.kind], "Default model")} open={false} onPress={busy ? undefined : chooseModel} />
            </PickGroup>
          </View>
        ) : null}
        <Text style={[styles.where, !to && { color: C.error }]}>{where}</Text>
        {error ? (
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}
      </SheetScroll>
      <View style={styles.buttons}>
        <Button kind="plain" label="Dismiss" onPress={() => closeBugReport()} disabled={busy} style={styles.button} />
        <Button label="Send" onPress={() => void send()} disabled={!to} busy={busy} busyLabel="Sending…" style={styles.button} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  shot: { height: 240, borderRadius: R.card, backgroundColor: C.night, marginBottom: 10 },
  box: {
    minHeight: 88,
    maxHeight: 160,
    backgroundColor: C.raised,
    borderRadius: R.card,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 12,
    color: C.text,
    fontSize: T.body,
    lineHeight: LH.body,
    textAlignVertical: "top",
  },
  where: { color: C.faint, fontSize: T.note, lineHeight: LH.note, marginTop: 8, marginHorizontal: 4 },
  error: { color: C.error, fontSize: T.note, lineHeight: LH.note, marginTop: 6, marginHorizontal: 4 },
  buttons: { flexDirection: "row", gap: 10, marginTop: 12, marginBottom: 4 },
  button: { flex: 1 },
});
