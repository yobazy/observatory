// Go to (S107), as Claude Duet's palette: a search button in the Chat and
// Tasks headers opens a sheet with one box over every channel, task and
// thread on every paired machine. With no text it lists what needs you,
// then what's new, the latest channels and recent threads; with text, the
// channels and then the tasks and threads that match, best first
// (nebula/goToView.ts, ranked by the shared goTo.ts). Each row says on its
// right whether it needs you or is new, and on which machine. A tap opens it.
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { router } from "expo-router";
import { goToLabel } from "@shared/nebula/goTo";
import { useApp } from "@/nebula/store";
import { useProjectGroups } from "@/nebula/fleet";
import { useTasks } from "@/nebula/useTasks";
import { goToRows, goToSections, type GoToRow } from "@/nebula/goToView";
import { channelHref, threadHref } from "@/nebula/routes";
import { track } from "@/metrics/track";
import { haptic } from "@/lib/haptics";
import { Sheet } from "./Sheet";
import { ProjectMark } from "./ProjectMark";
import { StatusDot } from "./StatusDot";
import { Glyph } from "./icons";
import { C, LH, R, T, TAP } from "@/theme";

/** The button by a tab's title, and its sheet. */
export function GoToButton({ from }: { from: "chat" | "tasks" }) {
  const [open, setOpen] = useState(false);
  // The sheet's list is worked out once it's first opened, then kept for the slide away.
  const [ever, setEver] = useState(false);
  return (
    <>
      <Pressable
        onPress={() => {
          haptic.tap();
          setEver(true);
          setOpen(true);
          track("action", "goto.open", { from });
        }}
        hitSlop={8}
        style={({ pressed }) => [styles.btn, pressed && { opacity: 0.7 }]}
        accessibilityRole="button"
        accessibilityLabel="Go to: search channels, tasks and threads"
      >
        <Glyph id="search" color={C.muted} size={17} bg={C.raised} />
      </Pressable>
      <Sheet open={open} title="Go to" onClose={() => setOpen(false)}>
        {ever ? <GoToBody open={open} onClose={() => setOpen(false)} /> : null}
      </Sheet>
    </>
  );
}

/** How far the keyboard reaches up the screen, so the list's foot can scroll above it. */
function useKeyboardHeight(): number {
  const [h, setH] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", (e) => setH(e.endCoordinates.height));
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setH(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return h;
}

function GoToBody({ open, onClose }: { open: boolean; onClose(): void }) {
  const [query, setQuery] = useState("");
  const [now] = useState(() => Date.now());
  const tasks = useTasks(now);
  const groups = useProjectGroups();
  const machines = useApp((s) => s.hosts.length);
  const rows = useMemo(() => goToRows(tasks.all, groups), [tasks.all, groups]);
  const sections = useMemo(() => goToSections(query, rows), [query, rows]);
  const { height } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  // Opened again: a fresh box, focused.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    const t = setTimeout(() => input.current?.focus(), 250);
    return () => clearTimeout(t);
  }, [open]);

  const go = (r: GoToRow) => {
    haptic.tap();
    Keyboard.dismiss();
    onClose();
    track("action", "goto.go", { kind: r.kind, via: query.trim() ? "search" : r.needsYou ? "needs" : r.isNew ? "new" : "recent" }, r.hostId ?? null);
    if (r.kind === "project" && r.group) router.push(channelHref(r.group.key));
    else if (r.hostId && r.agentId) router.push(threadHref(r.hostId, r.agentId));
  };

  return (
    <View style={{ height: Math.round(height * 0.72) }}>
      <View style={styles.box}>
        <Glyph id="search" color={C.faint} size={16} bg={C.raised} />
        <TextInput
          ref={input}
          value={query}
          onChangeText={setQuery}
          placeholder="Search channels, tasks and threads"
          placeholderTextColor={C.faint}
          style={styles.input}
          autoCorrect={false}
          autoCapitalize="none"
          clearButtonMode="while-editing"
          returnKeyType="go"
          onSubmitEditing={() => {
            const first = sections[0]?.rows[0];
            if (first) go(first);
          }}
          accessibilityLabel="Search channels, tasks and threads"
        />
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: keyboard + 12 }}>
        {!tasks.loaded && !rows.length ? (
          <Text style={styles.empty}>Connecting…</Text>
        ) : !sections.length ? (
          <Text style={styles.empty}>{query.trim() ? `Nothing matches “${query.trim()}”` : "No channels or threads yet"}</Text>
        ) : (
          sections.map((s) => (
            <View key={s.title}>
              <Text style={styles.head} accessibilityRole="header">
                {s.title}
              </Text>
              <View style={styles.group}>
                {s.rows.map((r, i) => (
                  <GoToRowView key={r.id} row={r} many={machines > 1} first={i === 0} onPress={() => go(r)} />
                ))}
              </View>
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

function GoToRowView({ row, many, first, onPress }: { row: GoToRow; many: boolean; first: boolean; onPress(): void }) {
  const label = goToLabel(row, many);
  const loud = row.needsYou ? C.waiting : row.isNew ? C.accent : C.faint;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, !first && styles.rowLine, pressed && { backgroundColor: C.press }]}
      accessibilityRole="button"
      accessibilityLabel={`${row.kind === "project" ? "Channel" : "Thread"} ${row.name}${row.detail ? `, ${row.detail}` : ""}${label ? `. ${label}` : ""}`}
    >
      <View style={styles.icon}>
        {row.group ? (
          <ProjectMark name={row.group.name} places={row.group.locations.map((l) => ({ hostId: l.hostId, path: l.path }))} size={24} />
        ) : row.status ? (
          <StatusDot status={row.status} size={9} />
        ) : null}
      </View>
      <View style={styles.words}>
        <Text style={[styles.name, row.isNew && { fontWeight: "700" }]} numberOfLines={1}>
          {row.name}
        </Text>
        {row.detail ? (
          <Text style={styles.detail} numberOfLines={1}>
            {row.detail}
          </Text>
        ) : null}
      </View>
      {label ? (
        <Text style={[styles.label, { color: loud }]} numberOfLines={1}>
          {label}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { width: 36, height: 36, borderRadius: R.pill, backgroundColor: C.raised, alignItems: "center", justifyContent: "center" },
  box: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: TAP,
    paddingHorizontal: 12,
    borderRadius: R.row,
    backgroundColor: C.raised,
    marginBottom: 6,
  },
  input: { flex: 1, color: C.text, fontSize: T.body, paddingVertical: 10 },
  head: { color: C.muted, fontSize: T.note, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6, paddingHorizontal: 8, paddingTop: 14, paddingBottom: 6 },
  group: { backgroundColor: C.raised, borderRadius: R.card, overflow: "hidden" },
  row: { minHeight: 54, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  icon: { width: 26, alignItems: "center" },
  words: { flex: 1, minWidth: 0 },
  name: { color: C.text, fontSize: T.label, lineHeight: LH.label },
  detail: { color: C.faint, fontSize: T.note, lineHeight: LH.note },
  label: { fontSize: T.note, fontWeight: "600", maxWidth: 140, textAlign: "right" },
  empty: { color: C.faint, fontSize: T.small, textAlign: "center", paddingVertical: 28 },
});
