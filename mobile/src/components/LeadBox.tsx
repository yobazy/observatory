// The reply box of a lead's chat (S77): its own component, so a key typed
// draws the box and nothing of the conversation over it. S84: what's sent is
// taken at the tap, the box cleared in the same moment.
import type { Ref } from "react";
import { StyleSheet, View } from "react-native";
import type { Agent } from "@shared/nebula/types";
import { unsentOf, useAttachments } from "@/nebula/attachments";
import { draftKey, useDraft } from "@/nebula/drafts";
import { sendFromBox, type Deliver } from "@/nebula/outbox";
import { noteTouch } from "@/nebula/appSaid";
import { haptic } from "@/lib/haptics";
import { useKeyboardUp } from "@/lib/keyboard";
import { C } from "@/theme";
import { Attached } from "./Attach";
import { ReplyField, RoundButton, type ReplyInput } from "./ReplyField";

export function LeadBox({
  hostId,
  agent,
  title,
  placeholder,
  border,
  foot,
  after,
  sendWord,
  deliver,
  onSent,
  instead,
  ref,
}: {
  hostId: string;
  agent: Agent;
  title: string;
  placeholder: string;
  border: string;
  /** The home indicator's room, which the keyboard takes the place of. */
  foot: number;
  /** The last entry on screen: this message's own copy comes after it. */
  after: number;
  /** "Queue" while it's mid-turn. */
  sendWord: string;
  deliver: Deliver;
  onSent(): void;
  /** Takes the words instead of sending them ("open the login thread"); false when it doesn't. */
  instead?(words: string): boolean;
  ref?: Ref<ReplyInput>;
}) {
  const [text, setText] = useDraft(draftKey(hostId, agent.id));
  const keyboard = useKeyboardUp(true);
  // Photos and videos going up are a message too.
  useAttachments();
  const canSend = !agent.archived && (!!text.trim() || unsentOf(draftKey(hostId, agent.id)).length > 0);
  const submit = () => {
    if (instead && !unsentOf(draftKey(hostId, agent.id)).length && instead(text.trim())) return void (haptic.press(), setText(""));
    if (!sendFromBox(hostId, agent.id, deliver, { after })) return;
    haptic.press();
    onSent();
  };
  return (
    <View style={[styles.foot, { paddingBottom: (keyboard ? 0 : foot) + 8 }]}>
      {agent.archived ? null : <Attached hostId={hostId} agentId={agent.id} draft={text} />}
      <View style={styles.bar}>
        <ReplyField ref={ref} hostId={hostId} agentId={agent.id} off={agent.archived} text={text} setText={(t) => (noteTouch(), setText(t))} placeholder={placeholder} label={`Message ${title}`} border={border}>
          <RoundButton onPress={submit} disabled={!canSend} label={sendWord} />
        </ReplyField>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  foot: { backgroundColor: C.night, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  bar: { paddingHorizontal: 12, paddingTop: 8 },
});
