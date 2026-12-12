// What a waiting thread asks, answered with buttons: a permission prompt or
// a menu read off its screen (question.ts, shared), with what it's about
// above. A menu that can't be read sends you to the terminal instead, since
// a typed reply would pick whatever row is lit.
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { Agent } from "@shared/nebula/types";
import { findQuestion, lastRows, looksLikePicker, type Choice, type Question } from "@shared/nebula/question";
import { answer } from "@/nebula/screen";
import { errText } from "@/nebula/client";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { terminalHref } from "@/nebula/routes";
import { C, MONO, R } from "@/theme";

/** True when the screen holds a question or menu this panel takes over. */
export function asksOnScreen(screen: string[] | null | undefined): boolean {
  return !!screen && (!!findQuestion(screen) || looksLikePicker(screen));
}

export function AskPanel({ hostId, agent, screen }: { hostId: string; agent: Agent; screen: string[] }) {
  const [busy, setBusy] = useState(false);
  const q = findQuestion(screen);

  const pick = async (question: Question, c: Choice) => {
    setBusy(true);
    haptic.press();
    try {
      await answer(hostId, agent, question, c);
      haptic.ok();
      if (c.typed) router.push(terminalHref(hostId, agent.id));
      else toast(`Answered: ${c.label}`);
    } catch (e) {
      haptic.warn();
      toast(errText(e));
    } finally {
      setTimeout(() => setBusy(false), 800);
    }
  };

  if (!q)
    return (
      <View style={styles.panel}>
        <Text style={styles.tail}>{lastRows(screen, 5).join("\n")}</Text>
        <Text style={styles.muted}>It's showing a menu this can't read.</Text>
        <Pressable onPress={() => router.push(terminalHref(hostId, agent.id))} style={styles.open} accessibilityRole="button">
          <Text style={styles.openText}>Answer in the terminal</Text>
        </Pressable>
      </View>
    );

  return (
    <View style={styles.panel} accessibilityRole="none" accessibilityLabel={`${agent.name} asks`}>
      {q.detail?.some((l) => l.trim()) ? (
        <Text style={styles.detail} numberOfLines={8}>
          {q.detail.join("\n").trim()}
        </Text>
      ) : null}
      {q.prompt ? <Text style={styles.prompt}>{q.prompt}</Text> : null}
      <View style={styles.choices}>
        {q.choices.map((c) => (
          <Pressable
            key={`${c.key}-${c.label}`}
            disabled={busy}
            onPress={() => void pick(q, c)}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy, checked: c.checked }}
            style={({ pressed }) => [styles.choice, c.selected && styles.current, pressed && { backgroundColor: C.press }, busy && { opacity: 0.5 }]}
          >
            <Text style={styles.key}>{c.checked === undefined ? c.key : c.checked ? "☑" : "☐"}</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{c.label}</Text>
              {c.note ? <Text style={styles.note}>{c.note}</Text> : null}
            </View>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 10, padding: 14, backgroundColor: C.panel, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  detail: { fontFamily: MONO, fontSize: 13, color: C.text, backgroundColor: C.term, borderRadius: R.row, padding: 10, overflow: "hidden" },
  prompt: { color: C.waiting, fontSize: 16, fontWeight: "600" },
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
  key: { color: C.faint, fontFamily: MONO, fontSize: 14, width: 18 },
  label: { color: C.text, fontSize: 16 },
  note: { color: C.faint, fontSize: 13, marginTop: 2 },
  tail: { fontFamily: MONO, fontSize: 12, color: C.muted },
  muted: { color: C.muted, fontSize: 14 },
  open: { alignSelf: "flex-start", backgroundColor: C.raised, borderRadius: R.pill, paddingHorizontal: 16, paddingVertical: 9 },
  openText: { color: C.accent, fontSize: 15, fontWeight: "600" },
});
