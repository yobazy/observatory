// The reply box: type a follow-up and send it into the thread's terminal,
// or Stop the turn under way.
import { useState } from "react";
import { draftKey, useDraft } from "@/nebula/drafts";
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from "react-native";
import type { Agent } from "@shared/nebula/types";
import { reply, stopTurn } from "@/nebula/screen";
import { errText } from "@/nebula/client";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { C, R } from "@/theme";
import { Mic, useDictation } from "./Mic";
import { withHeard } from "@/lib/dictation";
import { Press } from "./Motion";

export function Composer({ hostId, agent, bottom }: { hostId: string; agent: Agent; bottom: number }) {
  const [text, setText] = useDraft(draftKey(hostId, agent.id));
  const [busy, setBusy] = useState(false);
  const running = agent.status === "running";
  const canSend = !!text.trim() && !busy && !agent.archived;
  const dictation = useDictation(hostId) && !agent.archived;

  const send = async () => {
    if (!canSend) return;
    const said = text.trim();
    setBusy(true);
    haptic.press();
    try {
      if (!agent.alive) toast(`Starting ${agent.name}…`);
      await reply(hostId, agent, said);
      setText("");
      haptic.ok();
    } catch (e) {
      haptic.warn();
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    haptic.heavy();
    try {
      await stopTurn(hostId, agent);
      toast(`Stopped ${agent.name}`);
    } catch (e) {
      toast(errText(e));
    }
  };

  return (
    <View style={[styles.bar, { paddingBottom: bottom + 8 }]}>
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder={agent.archived ? "Archived" : running ? "Queue a follow-up…" : "Reply…"}
        placeholderTextColor={C.faint}
        multiline
        editable={!agent.archived}
        style={styles.input}
        accessibilityLabel={`Reply to ${agent.name}`}
      />
      {dictation && <Mic hostId={hostId} onText={(heard) => setText((t) => withHeard(t, heard))} />}
      {running && !text.trim() ? (
        <Press onPress={() => void stop()} scaleTo={0.9} style={[styles.btn, styles.stop]} accessibilityRole="button" accessibilityLabel="Stop">
          <View style={styles.square} />
        </Press>
      ) : (
        <Press
          onPress={() => void send()}
          disabled={!canSend}
          scaleTo={0.9}
          style={[styles.btn, !canSend && { opacity: 0.35 }]}
          accessibilityRole="button"
          accessibilityLabel="Send"
        >
          {busy ? <ActivityIndicator color={C.accentInk} size="small" /> : <Text style={styles.arrow}>↑</Text>}
        </Press>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 8,
    backgroundColor: C.night,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
  },
  input: {
    flex: 1,
    color: C.text,
    fontSize: 16,
    lineHeight: 21,
    backgroundColor: C.panel,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    paddingHorizontal: 14,
    paddingTop: 9,
    paddingBottom: 9,
    minHeight: 40,
    maxHeight: 140,
  },
  btn: { width: 40, height: 40, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center" },
  stop: { backgroundColor: C.raised, borderWidth: 1, borderColor: C.error },
  square: { width: 13, height: 13, borderRadius: 2, backgroundColor: C.error },
  arrow: { color: C.accentInk, fontSize: 21, fontWeight: "800", marginTop: -2 },
});
