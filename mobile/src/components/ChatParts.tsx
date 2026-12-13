// The pieces of a lead's chat (S77), as the desktop's ProjectChat.tsx draws
// them: your messages on the right, the lead's replies on the left in its
// tint (its face beside the first of a run), a question it passes on to you
// with Answer, the app's [observatory] lines as small centred lines, a task
// it started on four steps, and an ask with Yes and No. S82: a task reaching
// Merged while you watch gets a burst of sparks and a buzz, once.
import { useEffect, useRef, useState } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { inkOn, petTint, solidTint, type LeadEntry } from "@shared/nebula/leadChat";
import { taskStep, type ChatTask } from "@shared/nebula/projectChat";
import type { AskAction } from "@shared/nebula/leadActions";
import { Markdown } from "./Markdown";
import { LeadFace } from "./LeadFace";
import { mix } from "@/lib/colors";
import { threadHref } from "@/nebula/routes";
import { haptic } from "@/lib/haptics";
import { justMerged } from "@/lib/joy";
import { celebrate } from "@/lib/motion";
import { Burst } from "./Motion";
import { C, MONO, R, T } from "@/theme";

const FACE = 30;
const STEPS = ["Queued", "Running", "PR", "Merged"] as const;

export const tintOf = (lead: LeadEntry) => petTint(lead.pet);

/** Something you said: on the right. `note` under it says it hasn't gone
 *  yet; `footer`, a message on its way, where it is (S84). */
export function Mine({ text, note, footer, dim }: { text: string; note?: string; footer?: React.ReactNode; dim?: boolean }) {
  return (
    <View style={styles.mineWrap}>
      <View style={[styles.mine, note || dim ? { opacity: 0.7 } : null]}>
        <Text style={styles.mineText} selectable>
          {text}
        </Text>
      </View>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      {footer}
    </View>
  );
}

/** The lead's face beside the first bubble of a run; its room beside the rest. */
function Side({ lead, first }: { lead: LeadEntry; first: boolean }) {
  return first ? <LeadFace pet={lead.pet} size={FACE} /> : <View style={{ width: FACE }} />;
}

/** A reply, or part of one: on the left, in the lead's tint. */
export function Said({ lead, first, children }: { lead: LeadEntry; first: boolean; children: React.ReactNode }) {
  const t = tintOf(lead);
  return (
    <View style={[styles.saidRow, !first && { marginTop: -6 }]}>
      <Side lead={lead} first={first} />
      <View style={[styles.said, { backgroundColor: mix(t, C.raised, 0.14), borderColor: mix(t, C.panel, 0.28) }, first && { borderTopLeftRadius: 4 }]}>{children}</View>
    </View>
  );
}

export function SaidText({ lead, first, text }: { lead: LeadEntry; first: boolean; text: string }) {
  return (
    <Said lead={lead} first={first}>
      <Markdown text={text} />
    </Said>
  );
}

/** A question the lead passes on to you (`ASK_USER:`); Answer puts it on
 *  the reply box while it's the latest. */
export function Question({ lead, first, text, onAnswer }: { lead: LeadEntry; first: boolean; text: string; onAnswer?: () => void }) {
  const solid = solidTint(tintOf(lead));
  return (
    <Said lead={lead} first={first}>
      <Text style={styles.qLabel}>{onAnswer ? "Asks you" : "Asked you"}</Text>
      <Markdown text={text} />
      {onAnswer ? (
        <Pressable onPress={onAnswer} accessibilityRole="button" style={[styles.small, { backgroundColor: solid }]}>
          <Text style={[styles.smallText, { color: inkOn(solid) }]}>Answer</Text>
        </Pressable>
      ) : null}
    </Said>
  );
}

/** One of the app's [observatory] lines; one about a thread opens it. */
export function EventLine({ hostId, text, thread }: { hostId: string; text: string; thread?: string }) {
  if (!thread) return <Text style={styles.event}>{text}</Text>;
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        router.push(threadHref(hostId, thread));
      }}
      accessibilityRole="link"
      style={styles.eventLink}
    >
      <Text style={[styles.event, { textDecorationLine: "underline" }]}>{text}</Text>
    </Pressable>
  );
}

export function DayLine({ text }: { text: string }) {
  return <Text style={styles.day}>{text}</Text>;
}

const TONE = { running: C.running, done: C.done, bad: C.error, quiet: C.faint } as const;

/** A task the lead started, on the four steps: Queued, Running, PR, Merged. */
export function TaskCard({ hostId, task }: { hostId: string; task: ChatTask }) {
  const { step, text, tone } = taskStep(task);
  const color = TONE[tone];
  const before = useRef<number | null>(null);
  const [burst, setBurst] = useState(false);
  useEffect(() => {
    if (justMerged(before.current, { step, tone }) && celebrate(`merged:${hostId}/${task.agentId ?? task.branch}`, "merged", { hostId })) setBurst(true);
    before.current = step;
  }, [step, tone, hostId, task.agentId, task.branch]);
  return (
    <View style={styles.task}>
      {burst ? <Burst radius={90} /> : null}
      <View style={styles.taskLine}>
        <Text style={styles.taskWord}>Started</Text>
        <Text style={styles.branch} numberOfLines={1}>
          {task.branch}
        </Text>
        <Text style={[styles.taskState, { color }]} numberOfLines={1}>
          {text}
        </Text>
      </View>
      <View style={styles.steps}>
        {STEPS.map((s, i) => (
          <View key={s} style={styles.stepCol}>
            <View style={[styles.stepBar, i <= step && { backgroundColor: tone === "bad" && i === step ? C.error : tone === "done" ? C.done : C.running }]} />
            <Text style={[styles.stepLabel, i <= step && { color: C.muted }]}>{s}</Text>
          </View>
        ))}
      </View>
      {task.agentId ? (
        <Pressable onPress={() => router.push(threadHref(hostId, task.agentId!))} accessibilityRole="button" hitSlop={8} style={styles.open}>
          <Text style={styles.openText}>Open its thread</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** An ASK line as a row: Yes merges or archives, No lets it be. */
export function AskRow({
  lead,
  ask,
  done,
  threadName,
  onAnswer,
}: {
  lead: LeadEntry;
  ask: AskAction;
  done: string | null;
  threadName?: string;
  onAnswer(yes: boolean): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const solid = solidTint(tintOf(lead));
  const what = ask.what === "merge" ? `Merge #${ask.pr}?` : `Archive ${threadName ?? ask.agentId}?`;
  const press = (yes: boolean) => {
    setBusy(true);
    haptic.press();
    void onAnswer(yes).finally(() => setBusy(false));
  };
  return (
    <View style={[styles.ask, done ? { opacity: 0.6 } : { borderColor: mix(solid, C.panel, 0.5) }]}>
      <Text style={styles.askQ}>{what}</Text>
      <Text style={styles.askWhy}>{done ?? ask.why}</Text>
      {!done ? (
        <View style={styles.askBtns}>
          <Pressable disabled={busy} onPress={() => press(true)} accessibilityRole="button" style={[styles.btn, { backgroundColor: solid }, busy && { opacity: 0.5 }]}>
            <Text style={[styles.btnText, { color: inkOn(solid) }]}>Yes, {ask.what}</Text>
          </Pressable>
          <Pressable disabled={busy} onPress={() => press(false)} accessibilityRole="button" style={[styles.btn, styles.no, busy && { opacity: 0.5 }]}>
            <Text style={styles.btnText}>No</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

/** Three dots in a bubble while the lead works. */
export function Typing({ lead, first }: { lead: LeadEntry; first: boolean }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: 500, useNativeDriver: true }), Animated.timing(v, { toValue: 0, duration: 500, useNativeDriver: true })]));
    loop.start();
    return () => loop.stop();
  }, [v]);
  return (
    <Said lead={lead} first={first}>
      <View style={styles.dots} accessibilityLabel={`${lead.title} is working`}>
        {[0, 1, 2].map((i) => (
          <Animated.View key={i} style={[styles.typingDot, { opacity: v.interpolate({ inputRange: [0, 1], outputRange: i === 1 ? [1, 0.3] : [0.3, 1] }) }]} />
        ))}
      </View>
    </Said>
  );
}

const styles = StyleSheet.create({
  mineWrap: { alignSelf: "flex-end", maxWidth: "82%", alignItems: "flex-end", gap: 3 },
  mine: { backgroundColor: mix(C.running, C.raised, 0.18), borderRadius: 16, borderBottomRightRadius: 4, paddingHorizontal: 13, paddingVertical: 9 },
  mineText: { color: C.text, fontSize: 16, lineHeight: 22 },
  note: { color: C.faint, fontSize: 12 },
  saidRow: { flexDirection: "row", alignItems: "flex-start", gap: 8, maxWidth: "92%" },
  said: { flexShrink: 1, borderWidth: 1, borderRadius: 16, paddingHorizontal: 13, paddingVertical: 9, gap: 6 },
  qLabel: { color: C.waiting, fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5 },
  small: { alignSelf: "flex-start", borderRadius: R.pill, paddingHorizontal: 14, paddingVertical: 6 },
  smallText: { fontSize: 14, fontWeight: "700" },
  event: { color: C.faint, fontSize: 13, textAlign: "center" },
  eventLink: { alignSelf: "center", maxWidth: "86%" },
  day: { color: C.faint, fontSize: 12, fontWeight: "600", textAlign: "center", marginTop: 6 },
  task: { marginLeft: FACE + 8, gap: 8, padding: 11, borderRadius: R.row, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line, backgroundColor: C.night },
  taskLine: { flexDirection: "row", alignItems: "baseline", gap: 6 },
  taskWord: { color: C.muted, fontSize: 14 },
  branch: { color: C.text, fontFamily: MONO, fontSize: 13, flexShrink: 1 },
  taskState: { marginLeft: "auto", fontSize: 12, fontWeight: "700", flexShrink: 0, maxWidth: "55%" },
  steps: { flexDirection: "row", gap: 4 },
  stepCol: { flex: 1, gap: 3 },
  stepBar: { height: 4, borderRadius: 2, backgroundColor: C.raised },
  stepLabel: { color: C.faint, fontSize: T.tiny },
  open: { alignSelf: "flex-start" },
  openText: { color: C.accent, fontSize: 14 },
  ask: { marginLeft: FACE + 8, gap: 6, padding: 12, borderRadius: R.row, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel },
  askQ: { color: C.text, fontSize: 16, fontWeight: "600" },
  askWhy: { color: C.muted, fontSize: 14 },
  askBtns: { flexDirection: "row", gap: 8, marginTop: 2 },
  btn: { borderRadius: R.pill, paddingHorizontal: 16, paddingVertical: 8 },
  no: { backgroundColor: C.raised },
  btnText: { color: C.text, fontSize: 15, fontWeight: "700" },
  dots: { flexDirection: "row", gap: 4, paddingVertical: 6 },
  typingDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.muted },
});
