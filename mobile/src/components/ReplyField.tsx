// The row every reply box is: + for photos and videos, the box, the mic, and
// a round button. A thread's (Composer), a lead's chat (LeadBox) and the bar
// under a card (AnswerBar) all draw this one, so a reply is written the same
// way wherever it's to.
import { useEffect, useState, type ReactNode, type Ref } from "react";
import { StyleSheet, TextInput, useWindowDimensions, View } from "react-native";
import { withHeard } from "@/lib/dictation";
import { C, R, T } from "@/theme";
import { AttachButton } from "./Attach";
import { Glyph } from "./icons";
import { Mic, useDictation } from "./Mic";
import { Press, Swap } from "./Motion";

export type ReplyInput = React.ComponentRef<typeof TextInput>;

export function ReplyField({
  hostId,
  agentId,
  off,
  text,
  setText,
  placeholder,
  label,
  border,
  onHeard,
  onFocused,
  onMic,
  ref,
  children,
}: {
  hostId: string;
  agentId: string;
  /** Archived: nothing more goes to it. */
  off: boolean;
  text: string;
  setText(t: string | ((was: string) => string)): void;
  placeholder: string;
  label: string;
  /** The box's edge, in a lead's own tint. */
  border?: string;
  /** What the mic heard, where it's more than words for the box. */
  onHeard?(words: string): void;
  onFocused?(on: boolean): void;
  onMic?(on: boolean): void;
  ref?: Ref<ReplyInput>;
  /** The round button. */
  children?: ReactNode;
}) {
  const dictation = useDictation(hostId) && !off;
  // Sent, the box is a line tall at once: iOS keeps the old words' height
  // until something else has it measured again.
  const { fontScale } = useWindowDimensions();
  const [was, setWas] = useState(text);
  const [cleared, setCleared] = useState(false);
  if (was !== text) {
    setWas(text);
    setCleared(!!was && !text);
  }
  useEffect(() => {
    if (!cleared) return;
    const t = setTimeout(() => setCleared(false), 300);
    return () => clearTimeout(t);
  }, [cleared]);
  return (
    <View style={styles.row}>
      {off ? null : <AttachButton hostId={hostId} agentId={agentId} size={ROUND} />}
      <TextInput
        ref={ref}
        value={text}
        onChangeText={setText}
        onFocus={() => onFocused?.(true)}
        onBlur={() => onFocused?.(false)}
        placeholder={off ? "Archived" : placeholder}
        placeholderTextColor={C.faint}
        selectionColor={C.accent}
        multiline
        editable={!off}
        style={[styles.input, border ? { borderColor: border } : null, cleared && { height: Math.max(ROUND, Math.ceil(LINE * fontScale) + 19) }]}
        accessibilityLabel={label}
      />
      {dictation && <Mic hostId={hostId} size={ROUND} onText={onHeard ?? ((heard) => setText((t) => withHeard(t, heard)))} onBusy={onMic} />}
      {children}
    </View>
  );
}

/** Send, or Stop while the turn runs. */
export function RoundButton({ stop, disabled, label, onPress }: { stop?: boolean; disabled?: boolean; label: string; onPress(): void }) {
  return (
    <Press onPress={onPress} disabled={disabled} hitSlop={4} scaleTo={0.9} style={[styles.btn, stop && styles.stop, disabled && styles.off]} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }}>
      <Swap k={stop ? "stop" : "send"}>{stop ? <View style={styles.square} /> : <Glyph id="up" color={disabled ? C.faint : C.accentInk} size={18} />}</Swap>
    </Press>
  );
}

/** The round controls' size; each reaches 4 further every way. */
const ROUND = 40;
const LINE = 21;

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: {
    flex: 1,
    color: C.text,
    fontSize: T.body,
    lineHeight: LINE,
    backgroundColor: C.panel,
    borderRadius: ROUND / 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    paddingHorizontal: 14,
    paddingTop: 9,
    paddingBottom: 9,
    minHeight: ROUND,
    maxHeight: 140,
  },
  btn: { width: ROUND, height: ROUND, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center" },
  // Nothing to send yet: a quiet disc, not a faded bright one.
  off: { backgroundColor: C.raised },
  stop: { backgroundColor: C.raised, borderWidth: StyleSheet.hairlineWidth, borderColor: C.muted },
  square: { width: 12, height: 12, borderRadius: 3, backgroundColor: C.text },
});
