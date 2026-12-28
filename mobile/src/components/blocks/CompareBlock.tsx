// Options side by side: each trait's name over its row of values, so a
// phone's width goes to the words. Three or more scroll sideways, each value
// with its trait's name, so it's there wherever you've scrolled. A column's
// Pick answers the decision it's about, as its row under Needs you does.
import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { alike, answersAsk, type Compare } from "@shared/nebula/replyBlocks";
import { saidPlainly } from "@shared/nebula/blockText";
import { alpha } from "@/lib/colors";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { C, LH, MONO, R, SLOP, T, TAP } from "@/theme";
import { Press } from "../Motion";
import { useBlockHome } from "./context";
import { Frame, Words } from "./Words";

/** A column's width once they no longer fit side by side: the third shows its edge. */
const COLUMN = 118;

export function CompareBlock({ c }: { c: Compare }) {
  const home = useBlockHome();
  const [differs, setDiffers] = useState(false);
  const same = useMemo(() => alike(c), [c]);
  const some = same.some(Boolean) && !same.every(Boolean);
  const ask = home.asks.find((a) => a.n === c.ask);
  const linked = answersAsk(c, ask) ? ask! : null;
  const picked = linked ? home.picks[linked.n] : undefined;
  const live = home.live && !!home.pick;
  const wide = c.options.length > 2;
  const col = wide ? { width: COLUMN } : styles.half;
  const table = (
    <View style={styles.table}>
      <View style={styles.row}>
        {c.options.map((o) => {
          const on = !!o.letter && picked === o.letter;
          return (
            <View key={o.name} style={[styles.option, col, on && styles.on]}>
              <Text style={styles.name}>
                {o.letter ? <Text style={styles.letter}>{o.letter} </Text> : null}
                <Words text={o.name} />
              </Text>
              {o.pick ? <Text style={styles.suggested}>★ Recommended</Text> : null}
              {linked && o.letter && (live || on) ? (
                <Press
                  onPress={() => {
                    if (on) return;
                    haptic.tap();
                    home.pick!(linked.n, o.letter!);
                  }}
                  disabled={!live}
                  pop={on}
                  style={[styles.pick, on && styles.pickOn]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on, disabled: !live }}
                  accessibilityLabel={`${on ? "Picked" : "Pick"} ${o.letter}, ${saidPlainly(o.name)}`}
                >
                  <Text style={[styles.pickText, on && { color: C.accentInk }]}>{on ? "Picked" : "Pick"}</Text>
                </Press>
              ) : null}
            </View>
          );
        })}
      </View>
      {c.traits.map((t, i) =>
        differs && same[i] ? null : (
          <View key={t} style={styles.trait}>
            {wide ? null : <Words text={t} links style={styles.traitName} />}
            <View style={styles.row}>
              {c.options.map((o) => (
                <View key={o.name} style={col} accessible accessibilityLabel={`${saidPlainly(o.name)}, ${saidPlainly(t)}: ${saidPlainly(o.values[i]) || "not said"}`}>
                  {wide ? <Words text={t} links style={styles.traitName} /> : null}
                  <Words text={o.values[i] || "–"} links style={[styles.value, same[i] && styles.faint]} />
                </View>
              ))}
            </View>
          </View>
        ),
      )}
    </View>
  );
  return (
    <Frame
      title={c.title}
      links
      label="Comparison"
      aside={
        some ? (
          <Press
            onPress={() => {
              haptic.tap();
              layoutNext();
              setDiffers(!differs);
            }}
            hitSlop={SLOP}
            accessibilityRole="switch"
            accessibilityState={{ checked: differs }}
            accessibilityLabel="Only what differs"
          >
            <Text style={[styles.toggle, differs && { color: C.accent }]}>{differs ? "Show all" : "Differences"}</Text>
          </Press>
        ) : null
      }
    >
      {wide ? (
        <ScrollView horizontal style={{ flexGrow: 0 }} accessibilityLabel="Options, side by side">
          {table}
        </ScrollView>
      ) : (
        table
      )}
    </Frame>
  );
}

const styles = StyleSheet.create({
  table: { gap: 10 },
  row: { flexDirection: "row", gap: 10 },
  half: { flex: 1 },
  option: { gap: 6, padding: 10, borderRadius: R.row, backgroundColor: C.raised, borderWidth: 1, borderColor: C.raised },
  on: { borderColor: C.accent, backgroundColor: alpha(C.accent, 0.12) },
  name: { color: C.text, fontSize: T.small, lineHeight: LH.small, fontWeight: "600" },
  letter: { color: C.accent, fontFamily: MONO, fontWeight: "700" },
  suggested: { color: C.accent, fontSize: T.caption },
  pick: { minHeight: TAP, marginTop: "auto", borderRadius: R.pill, borderWidth: 1, borderColor: C.accent, alignItems: "center", justifyContent: "center" },
  pickOn: { backgroundColor: C.accent },
  pickText: { color: C.accent, fontSize: T.small, fontWeight: "700" },
  trait: { gap: 3, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 8 },
  traitName: { color: C.muted, fontSize: T.caption, fontWeight: "600" },
  value: { color: C.text, fontSize: T.small, lineHeight: LH.small },
  faint: { color: C.muted },
  toggle: { color: C.muted, fontSize: T.small, fontWeight: "600" },
});
