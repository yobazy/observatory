// One entry of a thread's conversation: what you said, what the agent said
// (markdown), and its tool calls folded into one line that opens on a tap.
import { memo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { failedSteps, stepsSentence, stepTook, thoughtLine, type Entry, type TStep } from "@shared/nebula/transcript";
import { Markdown } from "./Markdown";
import { C, MONO, R } from "@/theme";
import { haptic } from "@/lib/haptics";

function Steps({ steps, live }: { steps: TStep[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  const failed = failedSteps(steps);
  return (
    <View style={styles.steps}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          haptic.tap();
          setOpen(!open);
        }}
        style={styles.stepsHead}
      >
        <Text style={styles.chev}>{open ? "▾" : "▸"}</Text>
        <Text style={styles.stepsLine} numberOfLines={open ? undefined : 1}>
          {stepsSentence(steps, live)}
        </Text>
        {failed > 0 && <Text style={styles.failed}>{failed} failed</Text>}
      </Pressable>
      {open &&
        steps.map((s, i) => (
          <View key={i} style={styles.step}>
            <Text style={[styles.mark, { color: s.ok === false ? C.error : s.ok === null ? C.running : C.done }]}>
              {s.ok === false ? "✕" : s.ok === null ? "…" : "✓"}
            </Text>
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

export const EntryView = memo(function EntryView({ e, last }: { e: Entry; last: boolean }) {
  if (e.kind === "you")
    return (
      <View style={styles.you}>
        <Text style={styles.youText} selectable>
          {e.text}
        </Text>
      </View>
    );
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
  you: {
    alignSelf: "flex-end",
    maxWidth: "88%",
    backgroundColor: C.raised,
    borderRadius: 18,
    borderBottomRightRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  youText: { color: C.text, fontSize: 16, lineHeight: 22 },
  note: { color: C.faint, fontSize: 13, fontStyle: "italic" },
  steps: { borderRadius: R.row, backgroundColor: C.panel, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line, overflow: "hidden" },
  stepsHead: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, minHeight: 40 },
  chev: { color: C.faint, fontSize: 12, width: 10 },
  stepsLine: { color: C.muted, fontSize: 14, flex: 1 },
  failed: { color: C.error, fontSize: 13, fontWeight: "600" },
  step: { flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  mark: { fontSize: 13, width: 14, fontFamily: MONO },
  stepText: { color: C.text, fontSize: 13, flex: 1, fontFamily: MONO },
});
