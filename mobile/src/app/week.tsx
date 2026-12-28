// Your week (S181): the week in two minutes, as the desktop's Metrics › Your
// week has it (WeekView.tsx). What the review found worth fixing, what each
// rests on and the number it should move, then the week's numbers and the
// reviews before. You pick; it starts nothing.
import { UNDER_BAR } from "@/components/TabPage";
import { useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isObservatory } from "@shared/nebula/lead";
import { againTask, daysRead, failed, fateText, fileName, fixesUnderWay, triesText, movedText, outcomeText, readText, tallyText, targetText, valueText, weekLines, weekNews, weekTask, type Week, type WeekDo, type WeekReview, type WeekSuggestion } from "@shared/nebula/week";
import { readWeekAgain, useWeek, weekDo } from "@/metrics/week";
import { metricsHost } from "@/metrics/phone";
import { useApp } from "@/nebula/store";
import { toast } from "@/nebula/toast";
import { Button as Shared } from "@/components/Button";
import { Unpaired } from "@/components/Empty";
import { Reaching } from "@/components/Reaching";
import { EDGE } from "@/lib/edge";
import { ReadNotice } from "@/components/ReadNotice";
import { olderWords, tooOld } from "@/nebula/olderServer";
import { haptic } from "@/lib/haptics";
import { C, LH, MONO, R, SLOP, T, TAP } from "@/theme";

type Act = (d: WeekDo) => Promise<boolean>;

export default function YourWeek() {
  const { week, error } = useWeek(true);
  const host = metricsHost();
  const name = useApp((s) => s.hosts.find((h) => h.id === host)?.name ?? "your machine");
  const insets = useSafeAreaInsets();
  const [pulling, setPulling] = useState(false);
  const [busy, setBusy] = useState(false);
  const act: Act = async (d) => {
    haptic.tap();
    setBusy(true);
    try {
      await weekDo(d);
      return true;
    } catch (e) {
      toast(`Couldn't do that: ${e instanceof Error ? e.message : String(e)}`);
      // Refused, this page may be behind another's.
      void readWeekAgain();
      return false;
    } finally {
      setBusy(false);
    }
  };
  const fresh = !!weekNews(week);
  useEffect(() => {
    if (fresh) void weekDo({ do: "seen" }).catch(() => {});
  }, [fresh]);
  const [last, ...before] = week?.reviews ?? [];
  const lines = week ? weekLines(week.lines) : [];
  const fixes = week ? fixesUnderWay(week) : [];
  return (
    <ScrollView {...UNDER_BAR}
      contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 40 }]}
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={C.muted}
          onRefresh={async () => {
            setPulling(true);
            await readWeekAgain();
            setPulling(false);
          }}
        />
      }
    >
      {!week && !error ? (
        host ? <Reaching hosts={[host]} rows={5} label="Reading your week" /> : <Unpaired />
      ) : !week ? (
        tooOld(error) ? (
          // Trying again won't help: it's that machine that needs an update.
          <ReadNotice subject="your week" title={`Your week needs a newer Observatory on ${name}`} error={olderWords(name).how} hint={null} />
        ) : (
          <ReadNotice subject={`your week on ${name}`} error={error} hint={null} onAgain={() => void readWeekAgain()} />
        )
      ) : (
        <>
          <View style={styles.top}>
            <Text style={styles.heading} accessibilityRole="header">
              {last ? outcomeText(last) : week.settings.on ? "The first review is on its way" : "Get at most three suggestions a week"}
            </Text>
            <Text style={styles.note}>
              {last ? `${daysRead(last)}. ${readText(last)}` : week.settings.on ? "It runs on Monday mornings." : "Your own Claude reads what was counted and says what's worth fixing. It starts nothing."}
            </Text>
            {week.settings.on ? (
              <Button label={week.running ? "Reading your week…" : "Review the last seven days now"} quiet disabled={busy || week.running} onPress={() => void act({ do: "run" })} />
            ) : (
              <Text style={styles.note}>It&apos;s off. Turn it on in Observatory on your computer, in Settings › Privacy.</Text>
            )}
          </View>
          {last?.suggestions.map((s) => <Suggestion key={s.id} s={s} week={week} act={act} busy={busy} host={host} name={name} />)}
          {fixes.length > 0 && <Text style={styles.label}>Fixes you picked</Text>}
          {fixes.map((s) => (
            <View key={s.id} style={styles.card}>
              <Text style={styles.label}>{s.title}</Text>
              <Chosen s={s} week={week} act={act} busy={busy} host={host} name={name} />
            </View>
          ))}
          {lines.length > 0 && (
            <View style={styles.card}>
              <Text style={styles.label}>The last seven days</Text>
              {lines.map((l) => (
                <View key={l.id}>
                  <View style={styles.fact}>
                    <Text style={styles.what}>{l.what}</Text>
                    <Text style={styles.value}>{valueText(l.unit, l.value)}</Text>
                  </View>
                  <Text style={styles.note}>{movedText(l)}</Text>
                </View>
              ))}
            </View>
          )}
          {before.length > 0 && <Text style={styles.label}>Earlier weeks</Text>}
          {before.map((r) => (
            <Earlier key={r.at} r={r} week={week} act={act} busy={busy} host={host} name={name} />
          ))}
        </>
      )}
    </ScrollView>
  );
}

interface Parts {
  week: Week;
  act: Act;
  busy: boolean;
  host: string | null;
  name: string;
}

function Earlier({ r, ...rest }: Parts & { r: WeekReview }) {
  const [open, setOpen] = useState(false);
  const more = r.suggestions.length > 0;
  return (
    <>
      <Pressable disabled={!more} onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.old}>
        <Text style={styles.note}>{daysRead(r)}</Text>
        <Text style={styles.body}>{[outcomeText(r), tallyText(r)].filter(Boolean).join(": ")}</Text>
      </Pressable>
      {open && r.suggestions.map((s) => <Suggestion key={s.id} s={s} {...rest} />)}
    </>
  );
}

/** Where its fix is worked on: its project's machine has it, or it's Observatory's. */
function useProject(s: WeekSuggestion, host: string | null): string | undefined {
  const at = s.change?.project;
  return useApp((st) => (host ? Object.values(st.live[host]?.world.projects ?? {}).find((p) => (at ? p.repo_path === at : isObservatory(p)))?.id : undefined));
}

/** What became of one, and what you can still do about it. */
function Chosen({ s, week, act, busy, host }: Parts & { s: WeekSuggestion }) {
  const project = useProject(s, host);
  const doing = (label: string, d: WeekDo) => <Button label={label} quiet disabled={busy} onPress={() => void act(d)} />;
  return (
    <>
      <Text style={styles.note}>{[fateText(s, week), ...triesText(s, week)].join("\n")}</Text>
      <View style={styles.acts}>
        {failed(s) && !!project && !!host && <Button label="Undo or rethink it" quiet onPress={() => router.push({ pathname: "/new", params: { task: againTask(s, week), host, project } })} />}
        {!!s.change?.applied && !s.change.reverted && doing("Undo the change", { do: "revert", id: s.id })}
        {!s.change?.applied && !s.shipped && doing("Undo", { do: "choose", id: s.id, choice: null })}
        {s.chose === "picked" && !s.shipped && doing("It's in", { do: "shipped", id: s.id })}
      </View>
    </>
  );
}

function Suggestion({ s, week, act, busy, host, name }: Parts & { s: WeekSuggestion }) {
  const [open, setOpen] = useState(false);
  const project = useProject(s, host);
  const yours = !!s.change && !s.change.project;
  const start = async () => {
    if (!(await act({ do: "choose", id: s.id, choice: "picked" }))) return;
    if (host && project) router.push({ pathname: "/new", params: { task: weekTask(s, week), host, project } });
  };
  // The change is on the card, whole: the press is the yes to it.
  const approve = () => void act({ do: "apply", id: s.id });
  return (
    <View style={styles.card}>
      <Text style={[styles.title, s.chose === "rejected" && { color: C.muted }]}>{s.title}</Text>
      <Text style={styles.body}>{s.why}</Text>
      <Text style={styles.note}>Should move: {targetText(s, week)}</Text>
      <Text style={styles.note}>What you&apos;d gain: {s.gain}</Text>
      <Pressable hitSlop={SLOP} onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <Text style={styles.link}>{open ? "Hide what it rests on" : "What it rests on"}</Text>
      </Pressable>
      {open &&
        s.evidence.map((e) => (
          <Text key={e.id} style={styles.note}>
            {e.kind === "message" ? "You wrote, " : e.kind === "moment" ? "You marked, " : ""}
            {e.text}
          </Text>
        ))}
      {s.change && (
        <View style={styles.diff}>
          <Text style={styles.note}>
            {s.change.old ? "Changes" : "Adds to the end of"} {fileName(s.change.file)} on {name}
          </Text>
          {!!s.change.old && <Text style={[styles.code, { color: C.error }]}>{marked("-", s.change.old)}</Text>}
          <Text style={[styles.code, { color: C.done }]}>{marked("+", s.change.new)}</Text>
        </View>
      )}
      {s.chose ? (
        <Chosen s={s} week={week} act={act} busy={busy} host={host} name={name} />
      ) : (
        <View style={styles.acts}>
          <Button label={yours ? "Approve this change" : project ? "Start this fix" : "Pick it"} disabled={busy} onPress={yours ? approve : () => void start()} />
          <Button label="Not this one" quiet disabled={busy} onPress={() => void act({ do: "choose", id: s.id, choice: "rejected" })} />
        </View>
      )}
    </View>
  );
}

const marked = (sign: string, text: string) =>
  text
    .split("\n")
    .map((l) => `${sign} ${l}`)
    .join("\n");

const Button = ({ quiet, ...rest }: { label: string; quiet?: boolean; disabled?: boolean; onPress(): void }) => <Shared small kind={quiet ? "plain" : "accent"} style={styles.button} {...rest} />;

const styles = StyleSheet.create({
  page: { padding: 16, gap: 14 },
  top: { gap: 6 },
  heading: { color: C.text, fontSize: T.heading, lineHeight: LH.heading, fontWeight: "700" },
  title: { color: C.text, fontSize: T.title, lineHeight: LH.title, fontWeight: "700" },
  label: { color: C.text, fontSize: T.label, lineHeight: LH.label, fontWeight: "600" },
  body: { color: C.text, fontSize: T.body, lineHeight: LH.body },
  note: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  link: { color: C.link, fontSize: T.small, lineHeight: LH.small },
  card: { ...EDGE, backgroundColor: C.panel, borderRadius: R.card, padding: 14, gap: 8 },
  fact: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  what: { flex: 1, color: C.text, fontSize: T.label, lineHeight: LH.label },
  value: { color: C.text, fontSize: T.label, lineHeight: LH.label, fontWeight: "600", fontVariant: ["tabular-nums"] },
  old: { minHeight: TAP, justifyContent: "center" },
  diff: { gap: 6 },
  code: { fontFamily: MONO, fontSize: T.note, lineHeight: LH.note },
  acts: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 },
  button: { alignSelf: "flex-start" },
});
