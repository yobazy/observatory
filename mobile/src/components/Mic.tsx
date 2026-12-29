// The mic (S65): tap to record, tap again to stop, and what was said comes
// back as text from the machine's Whisper (`POST /transcribe`). Only when
// the machine says it has dictation (`/hello` features.dictation): the
// machine the reply or task is for.
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import { transcribe } from "@/api/api";
import { errText } from "@/nebula/client";
import { getApp, hostOf, useApp } from "@/nebula/store";
import { toast } from "@/nebula/toast";
import { audioType, recClock } from "@/lib/dictation";
import { keepAwake } from "@/lib/nativePhone";
import { haptic } from "@/lib/haptics";
import { TAP, C, R, T } from "@/theme";
import { Glyph } from "@/components/icons";

export function useDictation(hostId: string | null | undefined): boolean {
  return useApp((s) => !!hostId && s.live[hostId]?.hello?.features?.dictation === true);
}

export function Mic({ hostId, onText, onBusy, size = 40 }: { hostId: string; onText(text: string): void; onBusy?(on: boolean): void; size?: number }) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [state, setState] = useState<"idle" | "rec" | "busy">("idle");
  const [since, setSince] = useState(0);
  const [, tick] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  // The words come back seconds later: they go to what's typed by then.
  const say = useRef(onText);
  say.current = onText;

  // Left while recording: it ends there, and says so.
  const recording = useRef(false);
  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
      if (!recording.current) return;
      recording.current = false;
      void setAudioModeAsync({ allowsRecording: false }).catch(() => {});
      toast("The recording ended when you left. Nothing was kept.");
    },
    [],
  );

  useEffect(() => onBusy?.(state !== "idle"), [state]);
  // The phone locking itself would end the recording.
  useEffect(() => {
    if (state !== "rec") return;
    keepAwake(true);
    return () => keepAwake(false);
  }, [state]);
  // Gone mid-way, nothing is held up for it.
  const busy = useRef(onBusy);
  busy.current = onBusy;
  useEffect(() => () => busy.current?.(false), []);

  // Getting ready takes a moment: a second tap meanwhile isn't another start.
  const starting = useRef(false);
  const start = async () => {
    if (starting.current) return;
    starting.current = true;
    try {
      await begin();
    } finally {
      starting.current = false;
    }
  };
  const begin = async () => {
    const p = await requestRecordingPermissionsAsync();
    if (!p.granted) {
      haptic.warn();
      return toast("The mic is off for Observatory.", 5_000, undefined, { label: "Open Settings", run: () => void Linking.openSettings() });
    }
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
    recording.current = true;
    haptic.press();
    setSince(Date.now());
    setState("rec");
    timer.current = setInterval(() => tick((n) => n + 1), 500);
  };

  /** The recording's words. One that couldn't be read is kept to try again. */
  const hear = async (uri: string) => {
    try {
      const host = hostOf(getApp(), hostId);
      if (!host) throw new Error("That machine isn't paired any more.");
      const blob = await (await fetch(uri)).blob();
      const text = await transcribe(host, blob, audioType(uri, blob.type));
      if (!text) return toast("Nothing heard");
      haptic.ok();
      say.current(text);
    } catch (e) {
      haptic.warn();
      toast(`Not turned into words: ${errText(e)}`, 20_000, undefined, { label: "Try again", keep: true, run: () => void again(uri) });
    }
  };
  const again = async (uri: string) => {
    setState("busy");
    await hear(uri);
    setState("idle");
  };

  const stop = async (keep: boolean) => {
    recording.current = false;
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setState(keep ? "busy" : "idle");
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false });
      if (!keep || !recorder.uri) return;
      haptic.tap();
      await hear(recorder.uri);
    } catch (e) {
      haptic.warn();
      toast(errText(e));
    } finally {
      setState("idle");
    }
  };

  if (state === "rec")
    return (
      <View style={styles.rec}>
        <Pressable onPress={() => void stop(false)} accessibilityRole="button" accessibilityLabel="Cancel the recording" hitSlop={6}>
          <Glyph id="close" color={C.muted} size={14} />
        </Pressable>
        <View style={styles.redDot} />
        <Text style={styles.clock}>{recClock(Date.now() - since)}</Text>
        <Pressable
          onPress={() => void stop(true)}
          accessibilityRole="button"
          accessibilityLabel="Stop and type what I said"
          style={[styles.btn, { width: size, height: size, backgroundColor: C.error }]}
        >
          <View style={styles.square} />
        </Pressable>
      </View>
    );
  return (
    <Pressable
      onPress={() => void start().catch((e) => toast(errText(e)))}
      disabled={state === "busy"}
      accessibilityRole="button"
      accessibilityLabel="Dictate"
      hitSlop={Math.max(0, (TAP - size) / 2)}
      style={({ pressed }) => [styles.btn, { width: size, height: size }, pressed && { backgroundColor: C.press }]}
    >
      {state === "busy" ? <ActivityIndicator color={C.muted} size="small" /> : <MicGlyph />}
    </Pressable>
  );
}

/** A mic, drawn: no icon font needed. */
function MicGlyph() {
  return (
    <View style={{ alignItems: "center" }}>
      <View style={styles.capsule} />
      <View style={styles.cup} />
      <View style={styles.stem} />
    </View>
  );
}

const styles = StyleSheet.create({
  btn: { borderRadius: R.pill, alignItems: "center", justifyContent: "center", backgroundColor: C.raised },
  capsule: { width: 8, height: 12, borderRadius: 4, backgroundColor: C.text },
  cup: { width: 14, height: 7, borderBottomLeftRadius: 7, borderBottomRightRadius: 7, borderWidth: 1.6, borderTopWidth: 0, borderColor: C.text, marginTop: -4 },
  stem: { width: 1.6, height: 3, backgroundColor: C.text },
  rec: { flexDirection: "row", alignItems: "center", gap: 8 },
  redDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.error },
  clock: { color: C.text, fontSize: T.small, fontVariant: ["tabular-nums"], minWidth: 34 },
  square: { width: 12, height: 12, borderRadius: 2, backgroundColor: C.text },
});
