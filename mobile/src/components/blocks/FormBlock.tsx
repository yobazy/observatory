// A few short answers asked for at once, sent as one message. What you put
// in is kept until you send it: with this button, or with your next answer
// from the bar under the thread, which names it.
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { formSaid, valueOf, type Field, type Form } from "@shared/nebula/blockForm";
import { saidPlainly } from "@shared/nebula/blockText";
import { haptic } from "@/lib/haptics";
import { C, LH, R, T, TAP } from "@/theme";
import { Press } from "../Motion";
import { useBlockHome, useHeld } from "./context";
import { Frame, Words } from "./Words";

export function FormBlock({ form, raw }: { form: Form; raw: string }) {
  const { live: takes, said, waits, send } = useBlockHome();
  const [kept, setKept] = useHeld(raw);
  const told = formSaid(form, said);
  const live = takes && !told;
  const values = told ?? kept;
  const unsent = !live && !told && said !== null && Object.keys(kept).length > 0;
  return (
    <Frame title={form.title} label="Form">
      {form.fields.map((f) => (
        <FieldRow key={f.label} f={f} value={valueOf(f, values)} live={live} onSet={(v) => setKept({ ...kept, [f.label]: v })} />
      ))}
      {live && send ? (
        <Press onPress={send} style={styles.send} accessibilityRole="button" accessibilityLabel="Send answers">
          <Text style={styles.sendText}>Send answers</Text>
        </Press>
      ) : null}
      {told || unsent ? <Text style={[styles.told, waits && { color: C.muted }]}>{told ? (waits ? "Not sent yet. Retry or Edit your message." : "You answered this") : "These answers didn't go"}</Text> : null}
    </Frame>
  );
}

function FieldRow({ f, value, live, onSet }: { f: Field; value: string; live: boolean; onSet(v: string): void }) {
  const label = saidPlainly(f.label);
  return (
    <View style={styles.field} accessibilityRole={f.kind === "choice" ? "radiogroup" : undefined} accessibilityLabel={f.kind === "choice" ? label : undefined}>
      <Words text={f.label} style={styles.label} />
      {f.kind === "choice" ? (
        <View style={styles.choices}>
          {f.options.map((o) => {
            const on = value === o;
            return (
              <Pressable
                key={o}
                disabled={!live}
                onPress={() => {
                  haptic.tap();
                  onSet(o);
                }}
                style={({ pressed }) => [styles.choice, on && styles.choiceOn, !live && !on && { opacity: 0.45 }, pressed && { opacity: 0.7 }]}
                accessibilityRole="radio"
                accessibilityState={{ checked: on, disabled: !live }}
                accessibilityLabel={`${label}: ${saidPlainly(o)}`}
              >
                <Words text={o} style={[styles.choiceText, on && { color: C.accentInk }]} />
              </Pressable>
            );
          })}
        </View>
      ) : (
        <View style={styles.boxRow}>
          {live ? (
            <TextInput
              value={value}
              onChangeText={(t) => onSet(t.replace(/\n/g, " "))}
              // As tall as it wraps to, so all that's sent is in view; Return is done.
              multiline
              submitBehavior="blurAndSubmit"
              returnKeyType="done"
              keyboardType={/^-?\d+(\.\d+)?$/.test(f.start) ? "numbers-and-punctuation" : "default"}
              selectionColor={C.accent}
              style={styles.input}
              accessibilityLabel={f.unit ? `${label}, in ${f.unit}` : label}
            />
          ) : (
            <Text style={[styles.input, styles.still]}>{value || "–"}</Text>
          )}
          {f.unit ? <Text style={styles.unit}>{f.unit}</Text> : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  label: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { minHeight: TAP, minWidth: TAP, maxWidth: "100%", paddingHorizontal: 16, paddingVertical: 8, borderRadius: R.row, backgroundColor: C.raised, alignItems: "center", justifyContent: "center" },
  choiceOn: { backgroundColor: C.accent },
  choiceText: { color: C.text, fontSize: T.label, lineHeight: LH.label },
  boxRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: {
    flex: 1,
    minHeight: TAP,
    color: C.text,
    fontSize: T.body,
    lineHeight: LH.body,
    backgroundColor: C.raised,
    borderRadius: R.row,
    paddingHorizontal: 12,
    paddingTop: 11,
    paddingBottom: 11,
  },
  still: { backgroundColor: "transparent", paddingHorizontal: 0, minHeight: 0, paddingTop: 2, paddingBottom: 2 },
  unit: { color: C.muted, fontSize: T.label },
  send: { minHeight: TAP, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center" },
  sendText: { color: C.accentInk, fontSize: T.body, fontWeight: "700" },
  told: { color: C.done, fontSize: T.small, lineHeight: LH.small },
});
