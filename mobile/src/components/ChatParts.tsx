// The pieces of a lead's chat (S77), as the desktop's ProjectChat.tsx draws
// them: your messages on the right, the lead's replies on the left in its
// tint (its face beside the first of a run), a question it passes on to you
// with Answer, the app's [observatory] lines as small centred lines, a task
// it started on four steps, and an ask with Yes and No. S82: a task reaching
// Merged while you watch gets a burst of sparks and a buzz, once. S105: the
// bubbles are Bubble.tsx's, yours in the project's tint, the lead's in its
// pet's (the user kept that on 2026-12-14).
import { useEffect, useRef, useState, useContext } from "react";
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
import { celebrate, layoutNext, native, useReduceMotion } from "@/lib/motion";
import { useAwake } from "@/nebula/asleep";
import { Burst } from "./Motion";
import { Glyph } from "./icons";
import { Chevron } from "./icons/Chevron";
import { MediaHost } from "./mediaHost";
import { ReplyBubble, YouBubble } from "./Bubble";
import { C, MONO, R, SMALL, T, TAP } from "@/theme";

const FACE = 30;
const STEPS = ["Queued", "Running", "PR", "Merged"] as const;

export const tintOf = (lead: LeadEntry) => petTint(lead.pet);

/** Something you said: on the right, in the project's tint (S105; the
 *  plain colour in a chat with no project). `note` under it says it hasn't
 *  gone yet; `footer`, a message on its way, where it is (S84). */
export function Mine({ text, note, footer, dim, tint, attach }: { text: string; note?: string; footer?: React.ReactNode; dim?: boolean; tint?: string; attach?: readonly string[] }) {
  const media = useContext(MediaHost);
  return (
    <YouBubble text={text} media={media} attach={attach} tint={tint} dim={!!note || dim}>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      {footer}
    </YouBubble>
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
      <ReplyBubble style={[styles.said, { backgroundColor: mix(t, C.raised, 0.14), borderColor: mix(t, C.panel, 0.28), borderWidth: 1 }]}>{children}</ReplyBubble>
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
        <Pressable onPress={onAnswer} accessibilityRole="button" style={({ pressed }) => [styles.small, { backgroundColor: solid }, pressed && { opacity: 0.75 }]}>
          <Text style={[styles.smallText, { color: inkOn(solid) }]}>Answer</Text>
        </Pressable>
      ) : null}
    </Said>
  );
}

/** Past this an app's line is a note, such as what the top lead passed on: its
 *  first lines, and the rest on a tap. */
const NOTE_CHARS = 160;

/** One of the app's [observatory] lines; one about a thread opens it. */
export function EventLine({ hostId, text, thread }: { hostId: string; text: string; thread?: string }) {
  const [all, setAll] = useState(false);
  if (!thread) {
    if (text.length <= NOTE_CHARS) return <Text style={styles.event}>{text}</Text>;
    return (
      <Pressable
        onPress={() => {
          haptic.tap();
          layoutNext();
          setAll(!all);
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: all }}
        style={({ pressed }) => [styles.eventNote, pressed && { opacity: 0.7 }]}
      >
        <Text style={styles.event} numberOfLines={all ? undefined : 3}>
          {text}
        </Text>
        <Text style={styles.eventMore}>{all ? "Show less" : "Show all"}</Text>
      </Pressable>
    );
  }
  // A finished one's tick is drawn, not typed.
  const done = text.startsWith("✓ ");
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        router.push(threadHref(hostId, thread));
      }}
      accessibilityRole="link"
      style={({ pressed }) => [styles.eventLink, pressed && { backgroundColor: C.press }]}
    >
      {done ? <Glyph id="check" color={C.done} size={13} /> : null}
      <Text style={[styles.event, styles.eventText]} numberOfLines={3}>{done ? text.slice(2) : text}</Text>
      <Chevron color={C.faint} size={11} />
    </Pressable>
  );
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
            <Text style={[styles.stepLabel, i <= step && { color: C.muted }]} maxFontSizeMultiplier={SMALL} numberOfLines={1}>{s}</Text>
          </View>
        ))}
      </View>
      {task.agentId ? (
        <Pressable onPress={() => router.push(threadHref(hostId, task.agentId!))} accessibilityRole="button" style={({ pressed }) => [styles.open, pressed && { opacity: 0.6 }]}>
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
          <Pressable disabled={busy} onPress={() => press(true)} accessibilityRole="button" style={({ pressed }) => [styles.btn, { backgroundColor: solid }, (busy || pressed) && { opacity: busy ? 0.5 : 0.75 }]}>
            <Text style={[styles.btnText, { color: inkOn(solid) }]}>Yes, {ask.what}</Text>
          </Pressable>
          <Pressable disabled={busy} onPress={() => press(false)} accessibilityRole="button" style={({ pressed }) => [styles.btn, styles.no, pressed && { backgroundColor: C.press }, busy && { opacity: 0.5 }]}>
            <Text style={styles.btnText}>No</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

/** Three dots in a bubble while the lead works. */
export function Typing({ lead, first }: { lead: LeadEntry; first: boolean }) {
  const awake = useAwake();
  const still = useReduceMotion();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still || !awake) return v.setValue(0.5);
    const loop = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: 500, useNativeDriver: native }), Animated.timing(v, { toValue: 0, duration: 500, useNativeDriver: native })]));
    loop.start();
    return () => loop.stop();
  }, [v, still, awake]);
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
  note: { color: C.faint, fontSize: T.caption },
  saidRow: { flexDirection: "row", alignItems: "flex-start", gap: 8, maxWidth: "92%" },
  said: { flexShrink: 1, maxWidth: "100%", gap: 8 },
  qLabel: { color: C.waiting, fontSize: T.label, fontWeight: "600" },
  small: { alignSelf: "flex-start", minHeight: TAP, justifyContent: "center", borderRadius: R.pill, paddingHorizontal: 18 },
  smallText: { fontSize: T.small, fontWeight: "700" },
  event: { color: C.faint, fontSize: T.note, textAlign: "center" },
  eventNote: { alignSelf: "center", maxWidth: "86%", minHeight: TAP, gap: 4 },
  eventMore: { color: C.accent, fontSize: T.note, fontWeight: "600", textAlign: "center" },
  eventLink: { alignSelf: "center", maxWidth: "86%", flexDirection: "row", alignItems: "center", gap: 6, minHeight: TAP, paddingHorizontal: 14, borderRadius: R.pill },
  eventText: { color: C.muted, flexShrink: 1 },
  task: { marginLeft: FACE + 8, gap: 8, padding: 11, borderRadius: R.row, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line, backgroundColor: C.night },
  taskLine: { flexDirection: "row", alignItems: "baseline", gap: 6 },
  taskWord: { color: C.muted, fontSize: T.small },
  branch: { color: C.text, fontFamily: MONO, fontSize: T.note, flexShrink: 1 },
  taskState: { marginLeft: "auto", fontSize: T.caption, fontWeight: "700", flexShrink: 0, maxWidth: "55%" },
  steps: { flexDirection: "row", gap: 4 },
  stepCol: { flex: 1, gap: 3 },
  stepBar: { height: 4, borderRadius: 2, backgroundColor: C.raised },
  stepLabel: { color: C.faint, fontSize: T.tiny },
  open: { alignSelf: "flex-start", minHeight: TAP, justifyContent: "center", marginBottom: -10 },
  openText: { color: C.link, fontSize: T.small },
  ask: { marginLeft: FACE + 8, gap: 6, padding: 12, borderRadius: R.row, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel },
  askQ: { color: C.text, fontSize: T.body, fontWeight: "600" },
  askWhy: { color: C.muted, fontSize: T.small },
  askBtns: { flexDirection: "row", gap: 12, marginTop: 4 },
  btn: { minHeight: TAP, justifyContent: "center", borderRadius: R.pill, paddingHorizontal: 20 },
  no: { backgroundColor: C.raised },
  btnText: { color: C.text, fontSize: T.label, fontWeight: "700" },
  dots: { flexDirection: "row", gap: 4, paddingVertical: 6 },
  typingDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.muted },
});
