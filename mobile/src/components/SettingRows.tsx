// The rows of the phone's settings pages (S95): a row with its label, what
// it's set to and where that comes from, opening a sheet of its choices or a
// box to type in; a row with a switch; a read-only one. Every one is at
// least TAP tall and wraps at large text rather than cutting off.
// Calm-down round 1: IconRow, as iOS Settings draws a row (a small coloured
// tile, the label, what it's set to on the right, a switch or a ›), and an
// (i) that shows a row's or a group's explanation under it on a tap,
// instead of a sentence under every row.
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { Choice } from "@shared/nebula/settingsPages";
import { Sheet } from "./Sheet";
import { IconTile, type GlyphId } from "./icons";
import { haptic } from "@/lib/haptics";
import { C, LH, R, T, TAP } from "@/theme";

export function Toggle({ on, label, onChange, disabled }: { on: boolean; label: string; onChange(v: boolean): void; disabled?: boolean }) {
  return (
    <Pressable
      disabled={disabled}
      onPress={() => {
        haptic.tap();
        onChange(!on);
      }}
      hitSlop={7}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled }}
      accessibilityLabel={label}
      style={[styles.switch, on && styles.switchOn, disabled && styles.off]}
    >
      <View style={[styles.knob, on && styles.knobOn]} />
    </Pressable>
  );
}

/** A group of rows on a card, with its heading; its note behind an (i) by
 *  the heading. */
export function RowGroup({ title, note, raised, children }: { title?: string; note?: string; /** On a sheet: a shade darker than it. */ raised?: boolean; children: ReactNode }) {
  const [about, setAbout] = useState(false);
  return (
    <View style={styles.block}>
      {title || note ? (
        <View style={styles.headRow}>
          <Text style={[styles.section, { flex: 1 }]} accessibilityRole="header">
            {title ?? ""}
          </Text>
          {note ? <InfoButton on={about} label={title ?? "About this"} onPress={() => setAbout((a) => !a)} /> : null}
        </View>
      ) : null}
      {note && about ? <Text style={styles.note}>{note}</Text> : null}
      <View style={[styles.group, raised && { backgroundColor: C.night }]}>{children}</View>
    </View>
  );
}

/** (i): shows what something is for, or hides it again. */
export function InfoButton({ on, label, onPress }: { on: boolean; label: string; onPress(): void }) {
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      hitSlop={11}
      style={[styles.info, on && styles.infoOn]}
      accessibilityRole="button"
      accessibilityState={{ expanded: on }}
      accessibilityLabel={`About ${label}`}
    >
      <Text style={[styles.infoText, on && { color: C.accentInk }]} allowFontScaling={false}>
        i
      </Text>
    </Pressable>
  );
}

/** A note a page starts with, behind (i): one quiet line until tapped. */
export function PageNote({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        setOpen((o) => !o);
      }}
      style={styles.pageNote}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={open ? text : `${title}. Show more`}
    >
      <View style={[styles.info, open && styles.infoOn]}>
        <Text style={[styles.infoText, open && { color: C.accentInk }]} allowFontScaling={false}>
          i
        </Text>
      </View>
      <Text style={styles.pageNoteText}>{open ? text : title}</Text>
    </Pressable>
  );
}

/** A row as iOS Settings draws one: its coloured tile, its label (and a
 *  line under it only where the label can't say it), what it's set to on
 *  the right, then a switch, or a › when it opens something. `info`: an
 *  (i) that shows what it's for under it. */
export function IconRow({
  icon,
  tint,
  ink,
  label,
  sub,
  bad,
  value,
  info,
  tone,
  onPress,
  right,
  disabled,
  a11y,
  checked,
}: {
  icon?: GlyphId;
  tint?: string;
  /** The tile's glyph colour, dark on a pale tint. */
  ink?: string;
  label: string;
  sub?: string | null;
  /** The line under it says something's wrong. */
  bad?: boolean;
  value?: string | null;
  info?: string;
  /** The label's colour: an action's accent. */
  tone?: string;
  onPress?(): void;
  /** A switch, a button, a mark, in place of the ›. */
  right?: ReactNode;
  disabled?: boolean;
  a11y?: string;
  /** One of a few to pick from (a radio): ticked when it's the one. */
  checked?: boolean;
}) {
  const [about, setAbout] = useState(false);
  const body = (
    <>
      {icon && tint ? <IconTile id={icon} tint={tint} ink={ink} /> : null}
      <View style={styles.text}>
        <Text style={[styles.label, tone ? { color: tone } : null]}>{label}</Text>
        {sub ? <Text style={[styles.value, bad && { color: C.error }]}>{sub}</Text> : null}
      </View>
      {value ? (
        <Text style={styles.side} numberOfLines={2}>
          {value}
        </Text>
      ) : null}
      {info ? <InfoButton on={about} label={label} onPress={() => setAbout((a) => !a)} /> : null}
      {right ??
        (onPress ? (
          <Text style={styles.chevron} accessibilityElementsHidden importantForAccessibility="no">
            ›
          </Text>
        ) : null)}
    </>
  );
  return (
    <View>
      {onPress ? (
        <Pressable
          disabled={disabled}
          onPress={() => {
            haptic.tap();
            onPress();
          }}
          accessibilityRole={checked === undefined ? "button" : "radio"}
          accessibilityState={checked === undefined ? undefined : { checked }}
          accessibilityLabel={a11y ?? [label, sub, value].filter(Boolean).join(", ")}
          {...aboutA11y(info, () => setAbout((x) => !x))}
          style={({ pressed }) => [styles.row, styles.iconRow, pressed && { backgroundColor: C.press }, disabled && styles.off]}
        >
          {body}
        </Pressable>
      ) : (
        <View style={[styles.row, styles.iconRow, disabled && styles.off]}>{body}</View>
      )}
      {info && about ? <Text style={[styles.note, styles.rowNote, icon && tint ? { paddingLeft: 57 } : null]}>{info}</Text> : null}
    </View>
  );
}

/** The line between rows that have tiles: it starts where the words do. */
export const IconLine = () => <View style={[styles.line, { marginLeft: 57 }]} />;

export const RowLine = () => <View style={styles.line} />;

interface Base {
  label: string;
  /** What it's set to, with where it comes from. */
  value?: string | null;
  /** What it does, behind an (i). */
  info?: string | null;
  /** A line under it: why it's out of step, what it does. */
  note?: string | null;
  disabled?: boolean;
}

/** A row's (i) and what it shows. */
function useAbout(label: string, info?: string | null) {
  const [open, setOpen] = useState(false);
  return {
    button: info ? <InfoButton on={open} label={label} onPress={() => setOpen((o) => !o)} /> : null,
    note: info && open ? <Text style={[styles.note, styles.rowNote]}>{info}</Text> : null,
    toggle: () => setOpen((o) => !o),
  };
}

/** A row that's a button hides the (i) inside it from VoiceOver: the row
 *  says what it's for as its hint, and has About as an action. */
function aboutA11y(info: string | null | undefined, toggle: () => void, hint?: string | null) {
  if (!info) return hint ? { accessibilityHint: hint } : {};
  return {
    accessibilityHint: [hint, info].filter(Boolean).join(" "),
    accessibilityActions: [{ name: "about", label: "About" }],
    onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => e.nativeEvent.actionName === "about" && toggle(),
  };
}

/** A row that opens something: a sheet of choices, a box to type in. */
export function OpenRow({ label, value, info, note, disabled, onPress }: Base & { onPress(): void }) {
  const about = useAbout(label, info);
  // A short value sits on the right, as iOS has it; a long one under the label.
  const side = !!value && value.length <= 16;
  return (
    <View>
      <Pressable
        disabled={disabled}
        onPress={() => {
          haptic.tap();
          onPress();
        }}
        accessibilityRole="button"
        accessibilityLabel={value ? `${label}, ${value}` : label}
        {...aboutA11y(info, about.toggle, note)}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.press }, disabled && styles.off]}
      >
        <View style={styles.text}>
          <Text style={styles.label}>{label}</Text>
          {value && !side ? <Text style={styles.value}>{value}</Text> : null}
          {note ? <Text style={styles.note2}>{note}</Text> : null}
        </View>
        {side ? <Text style={styles.side}>{value}</Text> : null}
        {about.button}
        <Text style={styles.chevron} accessibilityElementsHidden importantForAccessibility="no">
          ›
        </Text>
      </Pressable>
      {about.note}
    </View>
  );
}

/** A row with a switch. */
export function SwitchRow({ label, value, info, note, disabled, on, onChange }: Base & { on: boolean; onChange(v: boolean): void }) {
  const about = useAbout(label, info);
  return (
    <View>
      <View style={[styles.row, disabled && styles.off]}>
        <View style={styles.text}>
          <Text style={styles.label}>{label}</Text>
          {value ? <Text style={styles.value}>{value}</Text> : null}
          {note ? <Text style={styles.note2}>{note}</Text> : null}
        </View>
        {about.button}
        <Toggle on={on} label={label} onChange={onChange} disabled={disabled} />
      </View>
      {about.note}
    </View>
  );
}

/** A row that only says. */
export function InfoRow({ label, value, note }: Base) {
  return (
    <View style={styles.row} accessible accessibilityLabel={value ? `${label}, ${value}` : label}>
      <View style={styles.text}>
        <Text style={styles.label}>{label}</Text>
        {value ? <Text style={styles.value}>{value}</Text> : null}
        {note ? <Text style={styles.note2}>{note}</Text> : null}
      </View>
    </View>
  );
}

/** Its choices, the one it's on ticked. */
export function ChoiceSheet({
  open,
  title,
  choices,
  current,
  onPick,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  choices: Choice[];
  current: string | null;
  onPick(id: string): void;
  onClose(): void;
  children?: ReactNode;
}) {
  return (
    <Sheet open={open} title={title} onClose={onClose} groups={[choices.map((c) => ({ label: c.label, detail: c.id === current ? "✓" : undefined, onPress: () => c.id !== current && onPick(c.id) }))]}>
      {children}
    </Sheet>
  );
}

/** A box to type a value in, saved with Save. */
export function TextSheet({
  open,
  title,
  value,
  hint,
  lines,
  placeholder,
  keyboard,
  onSave,
  onClose,
}: {
  open: boolean;
  title: string;
  value: string;
  hint?: string;
  lines?: number;
  placeholder?: string;
  keyboard?: "default" | "decimal-pad";
  onSave(v: string): void;
  onClose(): void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => {
    if (open) setText(value);
  }, [open, value]);
  const changed = text.trim() !== value.trim();
  return (
    <Sheet open={open} title={title} onClose={onClose}>
      <View style={styles.group}>
        <TextInput
          value={text}
          onChangeText={setText}
          multiline={!!lines}
          numberOfLines={lines}
          style={[styles.input, lines ? { minHeight: LH.body * lines + 24, textAlignVertical: "top" } : null]}
          placeholder={placeholder}
          placeholderTextColor={C.faint}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType={keyboard}
          accessibilityLabel={title}
        />
      </View>
      {hint ? <Text style={styles.note}>{hint}</Text> : null}
      <Pressable
        disabled={!changed}
        onPress={() => {
          haptic.ok();
          onSave(text);
          onClose();
        }}
        accessibilityRole="button"
        style={[styles.save, !changed && { opacity: 0.4 }]}
      >
        <Text style={styles.saveText}>Save</Text>
      </Pressable>
      <Pressable onPress={onClose} accessibilityRole="button" style={styles.cancel}>
        <Text style={styles.cancelText}>Cancel</Text>
      </Pressable>
    </Sheet>
  );
}

/** Pick one of a few, side by side, wrapping at large text. */
export function Segments({ choices, current, label, onPick, disabled }: { choices: Choice[]; current: string | null; label: string; onPick(id: string): void; disabled?: boolean }) {
  return (
    <View style={styles.segments} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {choices.map((c) => {
        const on = c.id === current;
        return (
          <Pressable
            key={c.id}
            disabled={disabled}
            onPress={() => {
              haptic.tap();
              if (!on) onPick(c.id);
            }}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled }}
            style={[styles.segment, on && styles.segmentOn, disabled && styles.off]}
          >
            <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{c.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export const rowStyles = StyleSheet.create({
  page: { padding: 16, gap: 18 },
  lead: { color: C.muted, fontSize: T.small, lineHeight: LH.small, paddingHorizontal: 4 },
});

const styles = StyleSheet.create({
  block: { gap: 8 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingRight: 8 },
  info: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.4, borderColor: C.faint, alignItems: "center", justifyContent: "center" },
  infoOn: { backgroundColor: C.muted, borderColor: C.muted },
  infoText: { color: C.faint, fontSize: 13, lineHeight: 16, fontWeight: "800", fontStyle: "italic" },
  iconRow: { minHeight: TAP + 8, paddingVertical: 8 },
  side: { color: C.muted, fontSize: T.label, lineHeight: LH.label, textAlign: "right", flexShrink: 1, maxWidth: "45%" },
  rowNote: { paddingHorizontal: 16, paddingBottom: 12, marginTop: -4 },
  pageNote: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingHorizontal: 4, minHeight: TAP, paddingVertical: 10 },
  pageNoteText: { flex: 1, color: C.muted, fontSize: T.small, lineHeight: LH.small },
  section: { color: C.muted, fontSize: T.note, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6, paddingHorizontal: 4 },
  group: { backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 16 },
  row: { minHeight: TAP + 16, paddingHorizontal: 16, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 12 },
  text: { flex: 1, gap: 2 },
  label: { color: C.text, fontSize: T.title, lineHeight: LH.title },
  value: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  note: { color: C.faint, fontSize: T.note, lineHeight: LH.note, paddingHorizontal: 4 },
  note2: { color: C.amber, fontSize: T.note, lineHeight: LH.note },
  chevron: { color: C.faint, fontSize: T.chevron },
  off: { opacity: 0.45 },
  // Off has its own outlined track, so it reads as a switch on a card or a sheet of any shade.
  switch: { width: 50, height: 30, borderRadius: 15, backgroundColor: C.raised, borderWidth: 1.5, borderColor: C.idle, padding: 2, justifyContent: "center" },
  switchOn: { backgroundColor: C.done, borderColor: C.done },
  knob: { width: 23, height: 23, borderRadius: 11.5, backgroundColor: C.text },
  knobOn: { alignSelf: "flex-end" },
  input: { color: C.text, fontSize: T.body, lineHeight: LH.body, paddingHorizontal: 16, paddingVertical: 12, minHeight: TAP + 6 },
  save: { backgroundColor: C.accent, borderRadius: R.pill, alignItems: "center", justifyContent: "center", minHeight: TAP + 6, marginTop: 12 },
  saveText: { color: C.accentInk, fontSize: T.title, fontWeight: "700" },
  cancel: { minHeight: TAP, alignItems: "center", justifyContent: "center", marginTop: 4, marginBottom: 6 },
  cancelText: { color: C.muted, fontSize: T.title },
  segments: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  segment: { minHeight: TAP, paddingHorizontal: 16, borderRadius: R.pill, backgroundColor: C.raised, justifyContent: "center" },
  segmentOn: { backgroundColor: C.accent },
  segmentText: { color: C.text, fontSize: T.label, lineHeight: LH.label },
  segmentTextOn: { color: C.accentInk, fontWeight: "700" },
});
