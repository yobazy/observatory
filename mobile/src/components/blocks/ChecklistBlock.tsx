// What's done and what's left. The agent's ticks stand as it wrote them; the
// open ones are yours, and go with your next answer (AnswerBar names them).
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Checklist } from "@shared/nebula/replyBlocks";
import { put, ticksSaid } from "@shared/nebula/blockForm";
import { saidPlainly } from "@shared/nebula/blockText";
import { alpha } from "@/lib/colors";
import { haptic } from "@/lib/haptics";
import { C, LH, T, TAP } from "@/theme";
import { Glyph } from "../icons";
import { useBlockHome, useHeld } from "./context";
import { Frame, Words } from "./Words";

export function ChecklistBlock({ list, raw }: { list: Checklist; raw: string }) {
  const { live: takes, said } = useBlockHome();
  const [ticks, setTicks] = useHeld(raw);
  const open = list.items.filter((i) => i.state === "open").map((i) => i.text);
  const told = ticksSaid(list.title, open, said);
  const live = takes && !told.length;
  const mine = live ? open.filter((t) => put(ticks, t)) : told;
  const counted = list.items.filter((i) => i.state !== "skipped").length;
  const done = list.items.filter((i) => i.state === "done").length + mine.length;
  return (
    <Frame title={list.title} label="Checklist" aside={<Text style={styles.count}>{`${done} of ${counted} done`}</Text>}>
      <View>
        {list.items.map((i) => {
          const yours = i.state === "open" && live;
          const on = i.state === "done" || mine.includes(i.text);
          return (
            <Pressable
              key={i.text}
              disabled={!yours}
              onPress={() => {
                haptic.tap();
                const { [i.text]: was, ...rest } = ticks;
                setTicks(was ? rest : { ...rest, [i.text]: "x" });
              }}
              style={({ pressed }) => [styles.item, yours && styles.yours, pressed && { opacity: 0.6 }]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on, disabled: !yours }}
              accessibilityLabel={`${i.state === "skipped" ? "Skipped: " : ""}${saidPlainly(i.text)}`}
            >
              <View style={[styles.box, on && (i.state === "done" ? styles.boxDone : styles.boxMine), !yours && !on && styles.boxQuiet]}>
                {on ? <Glyph id="check" color={i.state === "done" ? C.done : C.accentInk} size={13} /> : i.state === "skipped" ? <Text style={styles.dash}>–</Text> : null}
              </View>
              <Words text={i.text} style={[styles.text, i.state !== "open" && { color: C.muted }, i.state === "skipped" && styles.skipped]} />
            </Pressable>
          );
        })}
      </View>
    </Frame>
  );
}

const styles = StyleSheet.create({
  count: { color: C.muted, fontSize: T.note, lineHeight: LH.label, fontVariant: ["tabular-nums"] },
  item: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 6 },
  yours: { minHeight: TAP, paddingVertical: 11 },
  box: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, borderColor: C.muted, alignItems: "center", justifyContent: "center" },
  boxQuiet: { borderColor: C.line },
  boxDone: { borderColor: "transparent", backgroundColor: alpha(C.done, 0.18) },
  boxMine: { borderColor: C.accent, backgroundColor: C.accent },
  dash: { color: C.muted, fontSize: T.note, lineHeight: 16 },
  text: { flex: 1, color: C.text, fontSize: T.label, lineHeight: LH.label },
  skipped: { textDecorationLine: "line-through" },
});
