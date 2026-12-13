// What a thread's terminal asks, answered from the reader (S78), so the
// terminal is never needed for it: a question the desktop reads (question.ts,
// shared: a permission prompt, a numbered menu, plan approval,
// AskUserQuestion, an MCP server's row, the folder trust prompt) as its
// choices, with what it's about above; a y/n prompt as Yes and No; a menu it
// can't read with the arrow keys and ⏎; anything else with its last rows
// and a line to type. "Type into terminal" and the key row are under every
// one of them, and a choice that opens a line for your own answer opens it
// here. S83: the Decisions tab shows it under a thread's card, and takes
// the card away once it's answered (`onAnswered`). Round 3 review: a screen
// read before it came back in front shows dimmed, its buttons off, until
// it's read again (`fresh`): another question may be up by now. Decisions
// round 1: `compact` on a Decisions card: what it's about in a few lines,
// only the prompt's own last lines, Type into terminal as a quiet link
// (Terminal is in the card's ⋯).
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import type { Agent } from "@shared/nebula/types";
import { leavingProject, type Choice, type Question } from "@shared/nebula/question";
import { answer, readScreen } from "@/nebula/screen";
import { readAsk, type TerminalAsk } from "@/nebula/terminalAsk";
import { conn, errText } from "@/nebula/client";
import { terminalHref } from "@/nebula/routes";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { useKeyboardUp } from "@/lib/keyboard";
import { C, MONO, R, SLOP, T, TAP } from "@/theme";
import { KeyRow, TypeIn } from "./TypeIn";

/** y or n, after checking the same prompt is still up. */
async function answerYesNo(hostId: string, agent: Agent, prompt: string, word: string) {
  const lines = await readScreen(hostId, agent);
  const now = lines && readAsk(lines);
  if (now?.kind !== "yesno" || now.prompt !== prompt) throw new Error(`${agent.name} isn't asking that any more`);
  await conn(hostId).sendInput({ Agent: agent.id }, `${word}\r`);
}

/** `bottom`: the safe area under it, when it sits at the foot of the screen
 *  (dropped while the keyboard is up: it sits on the keyboard then).
 *  `fresh`: `ask` was read since its screen came back in front (useScreen). */
export function AskPanel({ hostId, agent, ask, fresh, onAnswered, bottom = 0, compact = false }: { hostId: string; agent: Agent; ask: TerminalAsk; fresh: boolean; onAnswered?: () => void; bottom?: number; compact?: boolean }) {
  const [sending, setSending] = useState(false);
  const busy = sending || !fresh;
  // The line to type on: open for a prompt only a typed line answers, or
  // once you ask for it, or once a choice opens one.
  const [typing, setTyping] = useState(ask.kind === "text");
  const [ownAnswer, setOwnAnswer] = useState(false);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const keyboard = useKeyboardUp();
  useEffect(() => {
    if (ask.kind === "text") setTyping(true);
  }, [ask.kind]);

  // S84: the tapped choice says Sending… at once, and a second tap before
  // the first is through does nothing.
  const [going, setGoing] = useState<string | null>(null);
  const once = useRef(false);
  const run = async (label: string, go: () => Promise<void>, after?: () => void) => {
    if (once.current) return;
    once.current = true;
    setSending(true);
    setGoing(label);
    haptic.press();
    try {
      await go();
      haptic.ok();
      toast(`Answered: ${label}`);
      after?.();
    } catch (e) {
      haptic.warn();
      toast(errText(e));
    } finally {
      setGoing(null);
      setTimeout(() => {
        once.current = false;
        setSending(false);
      }, 800);
    }
  };

  const pick = (q: Question, c: Choice) =>
    run(c.label, () => answer(hostId, agent, q, c), () => {
      // Its own answer goes on a line it opened: type it here.
      if (c.typed) {
        setOwnAnswer(true);
        setTyping(true);
        setTimeout(() => input.current?.focus(), 100);
      } else onAnswered?.();
    });

  const leaving = ask.kind === "question" ? leavingProject(ask.q) : null;
  return (
    <View style={[styles.panel, compact && styles.compact, bottom && !keyboard ? { paddingBottom: bottom + 8 } : null]} accessibilityLabel={`${agent.name} asks`}>
      {ask.kind === "question" ? (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrolled} keyboardShouldPersistTaps="handled">
          {leaving ? <Text style={styles.leaving}>Leaving {leaving}</Text> : null}
          {ask.q.detail?.some((l) => l.trim()) ? (
            <Text style={styles.detail} numberOfLines={compact ? 3 : 8}>
              {(compact ? ask.q.detail.filter((l) => l.trim()) : ask.q.detail).join("\n").trim()}
            </Text>
          ) : null}
          {ask.q.prompt ? <Text style={[styles.prompt, compact && styles.promptSmall]}>{ask.q.prompt}</Text> : null}
          <View style={styles.choices}>
            {ask.q.choices.map((c) => (
              <Pressable
                key={`${c.key}-${c.label}`}
                disabled={busy}
                onPress={() => void pick(ask.q, c)}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy, checked: c.checked }}
                style={({ pressed }) => [styles.choice, compact && styles.choiceSmall, c.selected && styles.current, pressed && { backgroundColor: C.press }, busy && going !== c.label && { opacity: 0.5 }]}
              >
                <Text style={styles.key}>{c.checked === undefined ? (c.keys ? "" : c.key) : c.checked ? "☑" : "☐"}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>{c.label}</Text>
                  {going === c.label ? <Text style={styles.note}>Sending…</Text> : c.note ? <Text style={styles.note}>{c.note}</Text> : null}
                </View>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      ) : (
        <>
          <Text style={styles.tail}>{(compact ? ask.tail.filter((l) => l.trim()).slice(-2) : ask.tail).join("\n")}</Text>
          {ask.kind === "yesno" ? (
            <View style={styles.row}>
              <Pressable disabled={busy} onPress={() => void run("Yes", () => answerYesNo(hostId, agent, ask.prompt, ask.yes), onAnswered)} accessibilityRole="button" style={[styles.btn, styles.yes, busy && { opacity: 0.5 }]}>
                <Text style={[styles.btnText, { color: C.accentInk }]}>{going === "Yes" ? "Sending…" : "Yes"}</Text>
              </Pressable>
              <Pressable disabled={busy} onPress={() => void run("No", () => answerYesNo(hostId, agent, ask.prompt, ask.no), onAnswered)} accessibilityRole="button" style={[styles.btn, busy && { opacity: 0.5 }]}>
                <Text style={styles.btnText}>{going === "No" ? "Sending…" : "No"}</Text>
              </Pressable>
            </View>
          ) : ask.kind === "menu" ? (
            <Text style={styles.muted}>A menu: move with ↑ ↓, pick with ⏎.</Text>
          ) : (
            <Text style={styles.muted}>It's waiting on this in its terminal.</Text>
          )}
        </>
      )}
      {typing || ask.kind === "menu" ? <KeyRow hostId={hostId} agent={agent} /> : null}
      {typing ? (
        <TypeIn ref={input} hostId={hostId} agent={agent} placeholder={ownAnswer ? "Your answer" : undefined} onSent={() => (setOwnAnswer(false), onAnswered?.())} />
      ) : null}
      <View style={styles.foot}>
        {!typing ? (
          <Pressable onPress={() => setTyping(true)} hitSlop={SLOP} accessibilityRole="button">
            <Text style={[styles.link, compact && styles.linkSmall]}>Type into terminal</Text>
          </Pressable>
        ) : null}
        {compact ? null : (
          <Pressable onPress={() => router.push(terminalHref(hostId, agent.id))} hitSlop={SLOP} accessibilityRole="button" style={{ marginLeft: "auto" }}>
            <Text style={styles.link}>Terminal</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 10, padding: 14, backgroundColor: C.panel, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  // A long question scrolls; the key row and the line under it stay put.
  scroll: { maxHeight: 440, flexGrow: 0 },
  scrolled: { gap: 10 },
  leaving: { color: C.waiting, fontSize: T.note, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5 },
  detail: { fontFamily: MONO, fontSize: T.note, color: C.text, backgroundColor: C.term, borderRadius: R.row, padding: 10, overflow: "hidden" },
  prompt: { color: C.waiting, fontSize: T.body, fontWeight: "600" },
  choices: { gap: 8 },
  choice: {
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
    minHeight: 46,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: R.row,
    backgroundColor: C.raised,
    borderWidth: 1,
    borderColor: C.raised,
  },
  current: { borderColor: C.accent },
  key: { color: C.faint, fontFamily: MONO, fontSize: T.small, width: 18 },
  label: { color: C.text, fontSize: T.body },
  note: { color: C.faint, fontSize: T.note, marginTop: 2 },
  tail: { fontFamily: MONO, fontSize: T.caption, color: C.text, backgroundColor: C.term, borderRadius: R.row, padding: 10, overflow: "hidden" },
  muted: { color: C.muted, fontSize: T.small },
  row: { flexDirection: "row", gap: 8 },
  btn: { borderRadius: R.pill, paddingHorizontal: 22, minHeight: TAP, justifyContent: "center", backgroundColor: C.raised },
  yes: { backgroundColor: C.accent },
  btnText: { color: C.text, fontSize: T.body, fontWeight: "700" },
  foot: { flexDirection: "row", alignItems: "center" },
  link: { color: C.accent, fontSize: T.label },
  compact: { gap: 8, paddingVertical: 12 },
  promptSmall: { fontSize: T.label },
  choiceSmall: { minHeight: TAP, paddingVertical: 8 },
  linkSmall: { fontSize: T.small, color: C.muted },
});
