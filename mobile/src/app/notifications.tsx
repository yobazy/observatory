// Settings › Notifications (S98), per machine: quiet hours (on, from, to,
// the nights), what pushes at once (waiting on you, stopped with an error,
// finished), the check-in times finished threads gather into, and the
// morning brief. Each is a key in that machine's desktop prefs
// (pushPrefs.ts), which its serve pushes by and its desktop shows under
// Settings › Notifications. Only the assistant's home sends the check-ins
// and the brief, for every machine; the page says which that is. It opens
// on the day strip (S108): the quiet hours, check-ins and brief drawn on a
// day, the quiet hours' edges dragged there.
import { Fragment, useCallback, useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  briefWords,
  checkInWords,
  DAY_NAMES,
  DAY_SHORT,
  daysKept,
  daysWords,
  hhmm,
  quietWords,
  readPushPrefs,
  type PushPrefKeys,
} from "@shared/nebula/pushPrefs";
import { changePush, loadMachine, useMachineSettings } from "@/nebula/machineSettings";
import { useAssistant } from "@/nebula/assistant";
import { useApp } from "@/nebula/store";
import { isOnline } from "@shared/hub/fleet";
import { QuietStrip } from "@/components/QuietStrip";
import { OpenRow, PageNote, RowGroup, RowLine, rowStyles, Segments, SwitchRow } from "@/components/SettingRows";
import { TimeSheet } from "@/components/TimeSheet";
import { asClock } from "@/lib/clock";
import { haptic } from "@/lib/haptics";
import { C, LH, R, T, TAP } from "@/theme";

type Editing = { key: "quietFrom" | "quietTo" | "briefAt" | "checkIn"; title: string; value: string; hint: string };
const WORDS = { quietFrom: "Quiet from", quietTo: "Quiet until", briefAt: "Morning brief" } as const;

export default function Notifications() {
  const { host } = useLocalSearchParams<{ host?: string }>();
  const hosts = useApp((s) => s.hosts);
  const [hostId, setHostId] = useState(host || hosts[0]?.id || "");
  const h = hosts.find((x) => x.id === hostId) ?? hosts[0];
  const live = useApp((s) => (h ? s.live[h.id] : undefined));
  const reached = isOnline(live);
  const m = useMachineSettings()[h?.id ?? ""];
  const { home } = useAssistant();
  const insets = useSafeAreaInsets();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [pulling, setPulling] = useState(false);
  const load = useCallback(() => (h ? loadMachine(h.id) : Promise.resolve()), [h?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  useEffect(() => {
    if (reached) void load();
  }, [reached, load]);
  if (!h) return null;

  const p = readPushPrefs(m?.prefs ?? {});
  const ready = reached && !!m;
  const set = <K extends keyof PushPrefKeys>(key: K, value: PushPrefKeys[K], what: string, label: string) => void changePush(h.id, key, value, what, label);
  const isHome = home?.hostId === h.id;
  const homeWords = !home
    ? "With the assistant off, no machine sends check-ins or a brief: each pushes its finished threads at once."
    : isHome
      ? `${h.name} is the assistant's home: it sends the check-ins and the morning brief, covering every machine it can see.`
      : `${home.name} is the assistant's home: it sends the check-ins and the brief. ${h.name} leaves its finished threads to it, and pushes what waits on you.`;
  const day = (d: number) => {
    haptic.tap();
    const next = p.quietDays.map((on, i) => (i === d ? !on : on));
    set("quietDays", daysKept(next), "Quiet nights", daysWords(next));
  };
  /** The check-ins with `was` made `now`: one more, moved, or gone. */
  const checkIn = (was: string, now: string | null) => {
    const list = [...new Set([...p.checkIns.filter((c) => c !== was), ...(now ? [now] : [])])].sort();
    set("checkIns", list, "Check-ins", checkInWords(list));
  };
  const time = (key: Editing["key"], title: string, value: string, hint: string) => () => setEditing({ key, title, value, hint });

  return (
    <ScrollView
      contentContainerStyle={[rowStyles.page, { paddingBottom: insets.bottom + 40 }]}
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={C.muted}
          onRefresh={async () => {
            setPulling(true);
            await load();
            setPulling(false);
          }}
        />
      }
    >
      {hosts.length > 1 ? (
        <View style={{ gap: 6 }}>
          <Segments label="Machine" choices={hosts.map((x) => ({ id: x.id, label: x.name }))} current={h.id} onPick={setHostId} />
        </View>
      ) : null}
      {!reached ? <Text style={styles.warn}>{h.name} isn't reached. Its notifications show once it is.</Text> : !m ? <Text style={rowStyles.lead}>Reading {h.name}'s notifications…</Text> : null}
      <QuietStrip p={p} disabled={!ready} onSave={(key, clock) => set(key, hhmm(clock), key === "quietFrom" ? "Quiet from" : "Quiet until", hhmm(clock))} />
      <PageNote
        title={!home ? "Check-ins are off" : isHome ? `${h.name} sends the check-ins` : `${home.name} sends the check-ins`}
        text={`${homeWords}${hosts.length > 1 ? " Each machine keeps its own settings; its desktop shows them under Settings › Notifications." : ""}`}
      />

      <RowGroup
        title="Quiet hours"
        note="Nothing pushes in them. What waits on you is pushed when they end, if it still does. Each night starts the evening of its day: Friday's runs into Saturday morning."
      >
        <SwitchRow
          label="Quiet hours"
          value={asClock(quietWords(p))}
          on={p.quietOn}
          disabled={!ready}
          onChange={(on) => set("quietHours", on, "Quiet hours", on ? quietWords({ ...p, quietOn: true }) : "Off")}
        />
        <RowLine />
        <OpenRow label="From" value={asClock(p.quietFrom)} disabled={!ready || !p.quietOn} onPress={time("quietFrom", "Quiet from", p.quietFrom, "Each night, from here.")} />
        <RowLine />
        <OpenRow
          label="Until"
          value={asClock(p.quietTo)}
          disabled={!ready || !p.quietOn}
          onPress={time("quietTo", "Quiet until", p.quietTo, "The next morning, when it's earlier than From.")}
        />
        <RowLine />
        <View style={[styles.days, (!ready || !p.quietOn) && { opacity: 0.6 }]}>
          <Text style={styles.label}>On these nights</Text>
          <Text style={styles.value}>{daysWords(p.quietDays)}</Text>
          <View style={styles.chips} accessibilityRole="none">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <Pressable
                key={d}
                disabled={!ready || !p.quietOn}
                onPress={() => day(d)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: p.quietDays[d], disabled: !ready || !p.quietOn }}
                accessibilityLabel={`${DAY_NAMES[d]} night`}
                style={({ pressed }) => [styles.chip, p.quietDays[d] && styles.chipOn, pressed && { opacity: 0.7 }]}
              >
                <Text style={[styles.chipText, p.quietDays[d] && styles.chipTextOn]} maxFontSizeMultiplier={1.2}>
                  {DAY_SHORT[d].slice(0, 2)}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      </RowGroup>

      <RowGroup title="Pushed at once" note="Outside quiet hours. The title is the project and thread; the line under it, the answer or the question.">
        <SwitchRow
          label="Waiting on you"
          value={p.pushWaiting ? null : "Only in the morning brief"}
          info="A question or a prompt, as it comes."
          on={p.pushWaiting}
          disabled={!ready}
          onChange={(on) => set("pushWaiting", on, "Waiting on you", on ? "on" : "off")}
        />
        <RowLine />
        <SwitchRow label="Stopped with an error" on={p.pushStopped} disabled={!ready} onChange={(on) => set("pushStopped", on, "Stopped with an error", on ? "on" : "off")} />
        <RowLine />
        <SwitchRow
          label="Finished"
          value={p.pushFinished ? null : "Gathered into the check-ins"}
          on={p.pushFinished}
          disabled={!ready}
          onChange={(on) => set("pushFinished", on, "Finished", on ? "pushed at once" : "gathered into check-ins")}
        />
      </RowGroup>

      <RowGroup
        title="Check-ins"
        note={`One push listing what finished since the last, opening Tasks. None when nothing did.${isHome || !home ? "" : ` ${home.name}'s times are the ones that count.`}`}
      >
        {p.checkIns.map((c) => (
          <Fragment key={c}>
            <OpenRow label={asClock(c)} value={p.pushFinished ? "Finished pushes at once" : ""} disabled={!ready} onPress={time("checkIn", "Check-in", c, "What finished since the last one, in one push.")} />
            <RowLine />
          </Fragment>
        ))}
        <OpenRow label={p.checkIns.length ? "Add a time" : "Add a check-in"} value={p.checkIns.length ? "" : "None now"} disabled={!ready} onPress={time("checkIn", "New check-in", "", "What finished since the last one, in one push.")} />
      </RowGroup>

      <RowGroup title="Morning brief" note="One push a day, after quiet hours: what finished overnight, what waits on you, and the Matrix's top idea. Opening the app shows it at the top of Chat.">
        <SwitchRow label="Morning brief" value={asClock(briefWords(p))} on={p.briefOn} disabled={!ready} onChange={(on) => set("briefOn", on, "Morning brief", on ? `at ${p.briefAt}` : "off")} />
        <RowLine />
        <OpenRow
          label="At"
          value={asClock(p.briefAt)}
          disabled={!ready || !p.briefOn}
          onPress={time("briefAt", "Morning brief at", p.briefAt, "Inside quiet hours, it waits for them to end.")}
        />
      </RowGroup>

      <TimeSheet
        // Its wheels start where the time is, so each opens on its own.
        key={`${editing?.key}/${editing?.value}`}
        open={!!editing}
        title={editing?.title ?? ""}
        value={editing?.value || (p.checkIns.length ? "" : "12:00")}
        hint={editing?.hint}
        onRemove={editing?.key === "checkIn" && editing.value ? () => checkIn(editing.value, null) : undefined}
        onSave={(now) => {
          if (!editing) return;
          if (editing.key === "checkIn") return checkIn(editing.value, now);
          set(editing.key, now, WORDS[editing.key], now);
        }}
        onClose={() => setEditing(null)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  warn: { color: C.amber, fontSize: T.small, lineHeight: LH.small, paddingHorizontal: 4 },
  days: { paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  label: { color: C.text, fontSize: T.title, lineHeight: LH.title },
  value: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  chips: { flexDirection: "row", gap: 4, marginTop: 8, marginHorizontal: -4 },
  chip: { flex: 1, minHeight: TAP, borderRadius: R.pill, backgroundColor: C.raised, alignItems: "center", justifyContent: "center" },
  chipOn: { backgroundColor: C.accent },
  chipText: { color: C.text, fontSize: T.label, lineHeight: LH.label },
  chipTextOn: { color: C.accentInk, fontWeight: "700" },
});
