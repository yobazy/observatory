// The reply box: type a follow-up and send it into the thread's terminal,
// or Stop the turn under way. S84: Send takes the words at the tap and
// clears the box in the same moment; the message shows in the thread at
// once and is the outbox's from then on (outbox.ts), so typing on, leaving
// the thread or losing the connection never changes or loses what went.
// S106: while the turn runs, Send gives way to a round Stop, fading in
// where it stood, and comes back as the turn ends. S111: the box's frame at
// the tap is kept, so the message's bubble starts there (lib/morph).
// + beside the box attaches photos and videos (Attach.tsx): they show over
// it as they go up, and a reply may be just them.
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { draftKey, useDraft } from "@/nebula/drafts";
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { Agent } from "@shared/nebula/types";
import { stopTurn } from "@/nebula/screen";
import { errText } from "@/nebula/client";
import { sendFromBox } from "@/nebula/outbox";
import { replyHint } from "@/nebula/threadWords";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { C, R } from "@/theme";
import { Mic, useDictation } from "./Mic";
import { withHeard } from "@/lib/dictation";
import { Press } from "./Motion";
import { typeInto } from "./ReplyEntry";
import { useKeyboardUp } from "@/lib/keyboard";
import { Fade } from "./Arrival";
import { frameOf, keepFrom } from "@/lib/morph";
import { AttachButton, Attached } from "./Attach";
import { unsentOf, useAttachments } from "@/nebula/attachments";

/** After a Send, Stop takes no tap for this long. */
const DOUBLE_TAP_MS = 800;
const PUT_DOWN_MS = 200;

/** `after`: the transcript's last entry on screen, so its copy of this message is found after it. */
export function Composer({
  hostId,
  agent,
  bottom,
  after,
  onWriting,
  asking,
  sending = false,
}: {
  hostId: string;
  agent: Agent;
  bottom: number;
  after: number;
  /** The box has the keyboard, or the mic is on: not to be swapped away. */
  onWriting?(on: boolean): void;
  /** What waits for the box to be put down, in words. */
  asking?: string | null;
  /** Your last message is on its way: the next one follows it. */
  sending?: boolean;
}) {
  const [text, setText] = useDraft(draftKey(hostId, agent.id));
  const running = agent.status === "running";
  // Photos still going up count: a reply may be just them.
  useAttachments();
  const going = unsentOf(draftKey(hostId, agent.id)).length > 0;
  const canSend = (!!text.trim() || going) && !agent.archived;
  const dictation = useDictation(hostId) && !agent.archived;
  // On the keyboard the home indicator's room isn't there.
  const keyboard = useKeyboardUp(true);
  // The button drawn at first is simply there; one swapped in fades in.
  const opened = useRef(false);
  const box = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => void (opened.current = true), []);
  const stopping = running && !text.trim() && !going;
  const [focused, setFocused] = useState(false);
  const [mic, setMic] = useState(false);
  const busy = focused || mic;
  useEffect(() => {
    if (busy) return onWriting?.(true);
    // A beat after it's put down, so a tap on Send that takes the focus still lands.
    const t = setTimeout(() => onWriting?.(false), PUT_DOWN_MS);
    return () => clearTimeout(t);
  }, [busy]);
  // Send gives way to Stop where it stood, so the second tap of a double tap would stop the turn.
  const sentAt = useRef(0);

  const send = () => {
    if (agent.archived) return;
    // What's in the box now, not what this render saw: a second tap in the same frame finds it empty.
    const frame = frameOf(box.current);
    const item = sendFromBox(hostId, agent.id, typeInto(hostId, agent), { after });
    if (!item) return;
    sentAt.current = Date.now();
    if (frame) keepFrom(item.id, frame);
    haptic.press();
  };

  const stop = async () => {
    if (Date.now() - sentAt.current < DOUBLE_TAP_MS) return;
    haptic.heavy();
    try {
      await stopTurn(hostId, agent);
      toast(`Stopped ${agent.name}`);
    } catch (e) {
      toast(errText(e));
    }
  };

  return (
    <View style={[styles.wrap, { paddingBottom: (keyboard ? 0 : bottom) + 8 }]}>
    {agent.archived ? null : <Attached hostId={hostId} agentId={agent.id} draft={text} />}
    {asking ? (
      <Pressable onPress={Keyboard.dismiss} disabled={mic} style={styles.asking} accessibilityRole="button" accessibilityLabel={`${asking}. Answer`}>
        <Text style={styles.askingText}>{asking}</Text>
        {mic ? null : <Text style={styles.answer}>Answer</Text>}
      </Pressable>
    ) : null}
    <View style={styles.bar}>
      {agent.archived ? null : <AttachButton hostId={hostId} agentId={agent.id} />}
      <TextInput
        ref={box}
        value={text}
        onChangeText={setText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={replyHint(agent.archived, running || sending)}
        placeholderTextColor={C.faint}
        multiline
        editable={!agent.archived}
        style={styles.input}
        accessibilityLabel={`Reply to ${agent.name}`}
      />
      {dictation && <Mic hostId={hostId} onText={(heard) => setText((t) => withHeard(t, heard))} onBusy={setMic} />}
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
  wrap: {
    backgroundColor: C.night,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
  },
  bar: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  asking: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 8, minHeight: 36 },
  askingText: { color: C.waiting, fontSize: 14, fontWeight: "600" },
  answer: { color: C.accent, fontSize: 15, fontWeight: "700" },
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
