// One entry of a thread's conversation: what you said, what the agent said
// (markdown), and its tool calls folded into one line that opens on a tap.
// S105: what you said is a bubble in the project's tint (`tint`).
import { memo, useContext, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { stepCounts, stepsSentence, stepTook, thoughtLine, type Entry, type TStep } from "@shared/nebula/transcript";
import { Markdown } from "./Markdown";
import { YouBubble } from "./Bubble";
import { MediaHost } from "./mediaHost";
import { C, LH, MONO, R, T, TAP } from "@/theme";
import { haptic } from "@/lib/haptics";
import { Glyph } from "@/components/icons";
import { Chevron } from "@/components/icons/Chevron";

function Steps({ steps, live }: { steps: TStep[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  const failed = stepCounts(steps).failed;
  return (
    <View style={styles.steps}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          haptic.tap();
          setOpen(!open);
        }}
        style={({ pressed }) => [styles.stepsHead, pressed && { backgroundColor: C.press }]}
      >
        <Chevron open={open} />
        <Text style={styles.stepsLine} numberOfLines={open ? undefined : 1}>
          {stepsSentence(steps, live)}
        </Text>
        {failed > 0 && <Text style={styles.failed}>{failed} failed</Text>}
      </Pressable>
      {open &&
        steps.map((s, i) => (
          <View key={i} style={styles.step}>
            <View style={styles.mark} accessibilityLabel={s.ok === false ? "Failed" : s.ok === null ? "Running" : "Done"}>
              <Glyph id={s.ok === false ? "close" : s.ok === null ? "more" : "check"} color={s.ok === false ? C.error : s.ok === null ? C.running : C.done} size={11} />
            </View>
            <Text style={styles.stepText} numberOfLines={3}>
              <Text style={{ color: C.muted }}>{s.tool} </Text>
              {s.target.split("\n")[0]}
              {stepTook(s) ? <Text style={{ color: C.faint }}> · {stepTook(s)}</Text> : null}
            </Text>
          </View>
        ))}
    </View>
  );
}

/** What you said in a thread, its pictures under it (mediaHost.ts). */
function ThreadYou({ text, tint }: { text: string; tint?: string }) {
  return <YouBubble text={text} tint={tint} media={useContext(MediaHost)} />;
}

export const EntryView = memo(function EntryView({ e, last, tint }: { e: Entry; last: boolean; tint?: string }) {
  if (e.kind === "you") return <ThreadYou text={e.text} tint={tint} />;
  if (e.kind === "stopped") return <Text style={styles.note}>Stopped</Text>;
  if (e.kind === "summary") return <Text style={styles.note}>Earlier conversation summarized</Text>;
  return (
    <View style={{ gap: 8 }}>
      {e.thought && <Text style={styles.note}>{thoughtLine(e.thought.secs)}</Text>}
      {e.kind === "steps" ? <Steps steps={e.steps} live={last && e.steps.some((s) => s.ok === null)} /> : <Markdown text={e.text} />}
    </View>
  );
});

const styles = StyleSheet.create({
  note: { color: C.faint, fontSize: T.note, fontStyle: "italic" },
  steps: { borderRadius: R.row, backgroundColor: C.panel, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line, overflow: "hidden" },
  stepsHead: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, minHeight: TAP },
  stepsLine: { color: C.muted, fontSize: T.small, flex: 1 },
  failed: { color: C.error, fontSize: T.note, fontWeight: "600" },
  step: { flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  mark: { width: 14, height: LH.note, alignItems: "center", justifyContent: "center" },
  stepText: { color: C.text, fontSize: T.note, lineHeight: LH.note, flex: 1, fontFamily: MONO },
});
