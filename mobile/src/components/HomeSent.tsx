// What's been sent from Home's box, newest first, over the box for a
// moment: the hold with its Undo, then where it started and on what.
import { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { Out } from "@shared/nebula/homeOut";
import { homeOut, takeBackWaiting, undoHome, useHomeOut, type HomeHow } from "@/nebula/homeDesk";
import { threadHref } from "@/nebula/routes";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { C, LH, R, T, TAP } from "@/theme";

/** Over the box at once; the rest are in the list as threads. */
const SHOWN = 2;
const STAYS_MS = 8_000;

export function HomeSent() {
  const out = useHomeOut();
  // One that failed always shows: its words are only there.
  const shown = out.filter((o, i) => i < SHOWN || o.state === "failed" || o.state === "starting");
  // Started, it's in the list as a thread: its row goes a moment later.
  const done = out.filter((x) => x.state === "started").map((x) => x.id).join(" ");
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => {
      layoutNext();
      for (const id of done.split(" ")) homeOut.dismiss(id);
    }, STAYS_MS);
    return () => clearTimeout(t);
  }, [done]);
  if (!shown.length) return null;
  return (
    <View style={{ gap: 8 }}>
      {shown.map((o) => (
        <SentRow key={o.id} o={o} />
      ))}
    </View>
  );
}

function SentRow({ o }: { o: Out<HomeHow> }) {
  const on = o.how.on ? ` · ${o.how.on}` : "";
  const words = o.waits ? `Starts in ${o.where} once ${o.how.at.hostName} is back` : o.how.chat && o.state === "starting" ? `Starting the chat${on}…` : {
    held: `Starting in ${o.where}${on}…`,
    starting: `Starting in ${o.where}${on}…`,
    started: `Started in ${o.where}${on}`,
    failed: o.maybe ? `May have started in ${o.where}. ${o.note}` : `Didn't start in ${o.where}: ${o.note}`,
  }[o.state];
  const act = (label: string, run: () => void) => (
    <Pressable
      onPress={() => {
        haptic.tap();
        layoutNext();
        run();
      }}
      style={({ pressed }) => [styles.act, pressed && { opacity: 0.6 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text style={styles.actText}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={styles.out}>
      <View style={{ flex: 1 }} accessibilityLiveRegion="polite">
        <Text style={styles.outText} numberOfLines={1}>
          {o.text.trim()}
        </Text>
        <Text style={[styles.outNote, o.state === "failed" && { color: C.error }]} numberOfLines={3}>
          {words}
        </Text>
      </View>
      {o.state === "held" ? act("Undo", () => undoHome(o.id)) : null}
      {o.waits ? act("Cancel", () => takeBackWaiting(o.id)) : null}
      {o.state === "failed" && !o.maybe ? act("Retry", () => void homeOut.again(o.id)) : null}
      {o.state === "failed" ? act("Edit", () => undoHome(o.id)) : null}
      {o.state === "started" && o.thread
        ? act("Open", () => {
            homeOut.dismiss(o.id);
            router.push(threadHref(o.how.at.hostId, o.thread!));
          })
        : null}
      {o.state === "started" || o.maybe ? act("Hide", () => homeOut.dismiss(o.id)) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  out: { flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 14, paddingRight: 6, paddingVertical: 6, borderRadius: R.card, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line, backgroundColor: C.panel },
  outText: { color: C.text, fontSize: T.label, lineHeight: LH.label },
  outNote: { color: C.muted, fontSize: T.note, lineHeight: LH.note },
  act: { minHeight: TAP, justifyContent: "center", paddingHorizontal: 10 },
  actText: { color: C.link, fontSize: T.label, fontWeight: "600" },
});
