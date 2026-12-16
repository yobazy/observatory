// The reply box: type a follow-up and send it into the thread's terminal,
// or Stop the turn under way. S84: Send takes the words at the tap and
// clears the box in the same moment; the message shows in the thread at
// once and is the outbox's from then on (outbox.ts), so typing on, leaving
// the thread or losing the connection never changes or loses what went.
// S106: while the turn runs, Send gives way to a round Stop, fading in
// where it stood, and comes back as the turn ends. S111: the box's frame at
// the tap is kept, so the message's bubble starts there (lib/morph). ＋
// attaches a photo or video from the phone (Attach.tsx): its path goes in
// the reply, its thumbnail over the box.
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { draftKey, useDraft } from "@/nebula/drafts";
import { StyleSheet, Text, TextInput, View } from "react-native";
import type { Agent } from "@shared/nebula/types";
import { stopTurn } from "@/nebula/screen";
import { errText } from "@/nebula/client";
import { sendFromBox } from "@/nebula/outbox";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { C, R } from "@/theme";
import { Mic, useDictation } from "./Mic";
import { withHeard } from "@/lib/dictation";
import { withPath, withoutPath } from "@/lib/attach";
import { AttachButton, AttachedStrip, type Attachment } from "./Attach";
import { Press } from "./Motion";
import { typeInto } from "./ReplyEntry";
import { useKeyboardUp } from "@/lib/keyboard";
import { Fade } from "./Arrival";
import { frameOf, keepFrom } from "@/lib/morph";

/** `after`: the transcript's last entry on screen, so its copy of this message is found after it. */
export function Composer({ hostId, agent, bottom, after }: { hostId: string; agent: Agent; bottom: number; after: number }) {
  const [text, setText] = useDraft(draftKey(hostId, agent.id));
  const running = agent.status === "running";
  const canSend = !!text.trim() && !agent.archived;
  const dictation = useDictation(hostId) && !agent.archived;
  // On the keyboard the home indicator's room isn't there.
  const keyboard = useKeyboardUp();
  // The button drawn at first is simply there; one swapped in fades in.
  const opened = useRef(false);
  const box = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => void (opened.current = true), []);
  const stopping = running && !text.trim();
  const [attached, setAttached] = useState<Attachment[]>([]);
  // Sent (the box cleared): what it carried goes with it.
  useEffect(() => {
    if (!text && attached.length) setAttached([]);
  }, [text, attached.length]);

  const send = () => {
    if (agent.archived) return;
    // What's in the box now, not what this render saw: a second tap in the same frame finds it empty.
    const frame = frameOf(box.current);
    const item = sendFromBox(hostId, agent.id, typeInto(hostId, agent), { after });
    if (!item) return;
    if (frame) keepFrom(item.id, frame);
    haptic.press();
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
    <View style={styles.wrap}>
      <AttachedStrip
        items={attached}
        text={text}
        onRemove={(a) => {
          setText((t) => withoutPath(t, a.path));
          setAttached((l) => l.filter((x) => x.path !== a.path));
        }}
      />
      <View style={[styles.bar, { paddingBottom: (keyboard ? 0 : bottom) + 8 }]}>
        {!agent.archived && (
          <AttachButton
            hostId={hostId}
            onAttach={(a) => {
              setText((t) => withPath(t, a.path));
              setAttached((l) => [...l.filter((x) => x.path !== a.path), a]);
            }}
          />
        )}
        <TextInput
          ref={box}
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
        <Fade key={stopping ? "stop" : "send"} on={opened.current}>
        {stopping ? (
          <Press onPress={() => void stop()} hitSlop={4} scaleTo={0.9} style={[styles.btn, styles.stop]} accessibilityRole="button" accessibilityLabel={`Stop ${agent.name}`}>
            <View style={styles.square} />
          </Press>
        ) : (
          <Press
            onPress={send}
            disabled={!canSend}
            hitSlop={4}
            scaleTo={0.9}
            style={[styles.btn, !canSend && { opacity: 0.35 }]}
            accessibilityRole="button"
            accessibilityLabel="Send"
          >
            <Text style={styles.arrow}>↑</Text>
          </Press>
        )}
        </Fade>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: C.night, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  bar: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 8,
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
  stop: { backgroundColor: C.raised, borderWidth: StyleSheet.hairlineWidth, borderColor: C.muted },
  square: { width: 12, height: 12, borderRadius: 3, backgroundColor: C.text },
  arrow: { color: C.accentInk, fontSize: 21, fontWeight: "800", marginTop: -2 },
});
