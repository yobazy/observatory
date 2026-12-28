// Typing into a thread's terminal from the reader (S78), for whatever its
// question panel has no button for: a line to send (Enter after it), and
// the keys a prompt is driven with, from the terminal's own key row (S49's
// TERM_KEYS, shared): Esc, Tab, the arrows, ⏎ and ^C.
import { forwardRef, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { Agent } from "@shared/nebula/types";
import { keyBytes, TERM_KEYS, type TermKeyId } from "@shared/web/termKeyBytes";
import { conn, errText } from "@/nebula/client";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { C, MONO, R, T, TAP } from "@/theme";

/** The keys a prompt is answered with; ⇧Tab and ^D stay on the terminal's row. */
const KEYS = TERM_KEYS.filter((k) => k.id !== "backtab" && k.id !== "ctrlD");

/** Type `text` into the terminal, then Enter on its own, as a prompt reads it. */
export async function typeLine(hostId: string, agent: Agent, text: string) {
  const session = { Agent: agent.id };
  const sendInput = (s: typeof session, d: string) => conn(hostId).sendInput(s, d);
  if (text) await sendInput(session, text.includes("\n") ? `\x1b[200~${text}\x1b[201~` : text);
  await new Promise((r) => setTimeout(r, 120));
  await sendInput(session, "\r");
}

/** `off`: what's on screen isn't known just now, so no key goes in blind. */
export function KeyRow({ hostId, agent, off, onKey }: { hostId: string; agent: Agent; off?: boolean; onKey?: () => void }) {
  const press = (id: TermKeyId) => {
    haptic.tap();
    conn(hostId)
      .sendInput({ Agent: agent.id }, keyBytes(id)).then(onKey, (e) => toast(errText(e)));
  };
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" style={styles.keyRow} contentContainerStyle={styles.keys}>
      {KEYS.map((k) => (
        <Pressable key={k.id} disabled={off} onPress={() => press(k.id)} accessibilityRole="button" accessibilityLabel={k.name} style={({ pressed }) => [styles.key, pressed && { backgroundColor: C.press }, off && { opacity: 0.4 }]}>
          <Text style={styles.keyText}>{k.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** "Type into terminal": a line and Send, which types it and presses Enter. */
export const TypeIn = forwardRef<React.ComponentRef<typeof TextInput>, { hostId: string; agent: Agent; placeholder?: string; /** The first letter of a line. */ onBegin?(): void; /** Is it still what `line` was typed for? Asked just before it goes. */ still(line: string): Promise<boolean>; onSent?: () => void }>(function TypeIn(
  { hostId, agent, placeholder, onBegin, still, onSent },
  ref,
) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const going = useRef(false);
  // S84: the line is taken at the tap and cleared in the same moment; a
  // second tap waits for the first. If it fails, it comes back to the line.
  const send = async () => {
    if (going.current) return;
    going.current = true;
    const line = text;
    setText("");
    setBusy(true);
    haptic.press();
    try {
      if (!(await still(line))) throw new Error("it asks something else now. Your words are still here");
      await typeLine(hostId, agent, line);
      haptic.ok();
      onSent?.();
    } catch (e) {
      haptic.warn();
      setText((now) => (now ? `${line}${now}` : line));
      toast(`Not typed: ${errText(e)}`, 5_000);
    } finally {
      going.current = false;
      setBusy(false);
    }
  };
  return (
    <View style={styles.line}>
      <TextInput
        selectionColor={C.accent}
        ref={ref}
        value={text}
        onChangeText={(t) => {
          if (t && !text) onBegin?.();
          setText(t);
        }}
        onSubmitEditing={() => void send()}
        placeholder={placeholder ?? "Type into terminal"}
        placeholderTextColor={C.faint}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="send"
        style={styles.input}
        accessibilityLabel={`Type into ${agent.name}'s terminal`}
      />
      <Pressable onPress={() => void send()} disabled={busy} accessibilityRole="button" accessibilityLabel="Send, then Return" style={[styles.send, busy && { opacity: 0.5 }]}>
        <Text style={styles.sendText}>{busy ? "Sending…" : text ? "Send" : "⏎"}</Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  // Over the keyboard the question gives way, not the keys.
  keyRow: { flexGrow: 0, flexShrink: 0 },
  keys: { gap: 6 },
  key: { minWidth: 40, minHeight: 36, paddingHorizontal: 10, borderRadius: 8, backgroundColor: C.raised, alignItems: "center", justifyContent: "center" },
  keyText: { color: C.text, fontSize: T.label, fontFamily: MONO },
  line: { flexDirection: "row", gap: 8, alignItems: "center" },
  input: { flex: 1, color: C.text, fontFamily: MONO, fontSize: T.label, backgroundColor: C.term, borderRadius: R.row, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line, paddingHorizontal: 12, minHeight: TAP },
  send: { minHeight: TAP, minWidth: 56, paddingHorizontal: 14, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center" },
  sendText: { color: C.accentInk, fontSize: T.label, fontWeight: "800" },
});
