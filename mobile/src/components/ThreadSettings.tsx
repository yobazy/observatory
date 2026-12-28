// A thread's settings sheet (S95), from its ⋯ and a long press on its row:
// its name (Save renames it), its care, don't compact it while idle, don't
// auto-continue it after a usage limit, the model and effort nebula started
// it with (read only: they're set at launch), then Restart and Archive (with
// Undo) or Unarchive, all in one scroll so large text cuts nothing off.
// Mounted once in the app's frame. Calm-down round 3: the two switches are
// named for what they do when on ("Compact while idle", "Continue after a
// limit"), as Settings names the machine's, with what they do behind (i);
// no note under Care or the model.
import { archiveRow, menuGone, sureRestart } from "@/nebula/threadActions";
import { useThreadWork } from "@/nebula/items";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { launchWords, THREAD_CARE, threadCareOf } from "@shared/nebula/settingsPages";
import { openThreadSettings, renameThread, setThreadFlag, unarchiveThread, useThreadSettingsOpen } from "@/nebula/threadSettings";
import { changeThreadCare, loadMachine, useMachineSettings } from "@/nebula/machineSettings";
import { useThreadHealth } from "@/nebula/health";
import { useLive } from "@/nebula/store";
import { Sheet, SheetScroll } from "./Sheet";
import { IconLine, IconRow, InfoRow, RowGroup, RowLine, Segments, Toggle } from "./SettingRows";
import { TINT } from "./icons";
import { haptic } from "@/lib/haptics";
import { C, LH, R, T, TAP } from "@/theme";

export function ThreadSettings() {
  const at = useThreadSettingsOpen();
  const hostId = at?.hostId ?? "";
  const live = useLive(hostId);
  const agent = at ? live.world.agents[at.agentId] : undefined;
  // S161: a builder's reviews are archived with it.
  const work = useThreadWork(hostId ?? "", live.world, at?.agentId ?? "");
  const health = useThreadHealth(hostId, agent?.id);
  const m = useMachineSettings()[hostId];
  const { height } = useWindowDimensions();
  const [name, setName] = useState("");
  useEffect(() => {
    if (!at) return;
    void loadMachine(at.hostId);
  }, [at]);
  useEffect(() => setName(agent?.name ?? ""), [agent?.id, agent?.name]);
  const close = () => openThreadSettings(hostId, null);
  if (!at || !agent) return <Sheet open={false} onClose={close} />;

  const care = m ? threadCareOf(m, agent.id) : null;
  const launch = launchWords(agent);
  const renamed = name.trim() && name.trim() !== agent.name;
  const save = () => {
    haptic.ok();
    void renameThread(hostId, agent, name);
  };
  const live2 = !agent.archived;

  return (
    <Sheet open title={`${agent.name} · settings`} onClose={close}>
      {/* All of it scrolls as one, its actions too, so at large text no row
          is cut off or covered. */}
      <SheetScroll style={{ maxHeight: height * 0.82 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.nameRow}>
          <TextInput
            selectionColor={C.accent}
            value={name}
            onChangeText={setName}
            onSubmitEditing={() => renamed && save()}
            returnKeyType="done"
            style={styles.input}
            accessibilityLabel="Name"
            placeholder="Name"
            placeholderTextColor={C.faint}
          />
          <Pressable disabled={!renamed} onPress={save} accessibilityRole="button" accessibilityLabel="Rename" style={[styles.rename, !renamed && { opacity: 0.4 }]}>
            <Text style={styles.renameText}>Rename</Text>
          </Pressable>
        </View>
        <View style={{ gap: 8 }}>
          <Text style={styles.label}>Care</Text>
          <Segments label="Care" choices={THREAD_CARE} current={care} disabled={!m} onPick={(v) => void changeThreadCare(hostId, agent.id, v, THREAD_CARE.find((c) => c.id === v)!.label)} />
          {m ? null : <Text style={styles.hint}>Reading the machine's settings…</Text>}
        </View>
        <RowGroup raised>
          <IconRow
            icon="compress"
            tint={TINT.orange}
            label="Compact while idle"
            info="When the machine's Compact while idle is on, this thread gets /compact before its hour-long cache runs out. Off leaves it as it is, however long it sits."
            right={<Toggle on={!health?.noCompact} label="Compact while idle" onChange={(on) => void setThreadFlag(hostId, agent, "noCompact", !on)} />}
          />
          <IconLine />
          <IconRow
            icon="clock"
            tint={TINT.teal}
            label="Continue after a limit"
            info="When the machine's Continue after a limit is on, this thread goes on a minute after a usage limit resets. Off: it waits for you."
            right={<Toggle on={!health?.noContinue} label="Continue after a limit" onChange={(on) => void setThreadFlag(hostId, agent, "noContinue", !on)} />}
          />
          <RowLine />
          <InfoRow label="Model" value={launch.model} />
          <RowLine />
          <InfoRow label="Effort" value={launch.effort} note={null} />
        </RowGroup>
        <RowGroup raised>
          {(live2
            ? [
                { label: "Restart", run: () => void setTimeout(() => sureRestart(hostId, agent), menuGone()) },
                { label: "Archive", run: () => archiveRow(hostId, agent, work.builder?.id === agent.id ? [work.builder, ...work.reviewers] : undefined) },
              ]
            : [{ label: "Unarchive", run: () => void unarchiveThread(hostId, agent) }]
          ).map((a, i) => (
            <View key={a.label}>
              {i > 0 && <RowLine />}
              <Pressable
                onPress={() => {
                  haptic.tap();
                  close();
                  a.run();
                }}
                accessibilityRole="button"
                style={({ pressed }) => [styles.action, pressed && { backgroundColor: C.press }]}
              >
                <Text style={styles.actionText}>{a.label}</Text>
              </Pressable>
            </View>
          ))}
        </RowGroup>
        <Pressable onPress={close} accessibilityRole="button" style={({ pressed }) => [styles.done, pressed && { backgroundColor: C.press }]}>
          <Text style={styles.doneText}>Done</Text>
        </Pressable>
      </SheetScroll>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: 14, paddingBottom: 12 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  input: { flex: 1, minWidth: 160, minHeight: TAP + 4, color: C.text, fontSize: T.body, backgroundColor: C.raised, borderRadius: R.row, paddingHorizontal: 14 },
  rename: { minHeight: TAP + 4, paddingHorizontal: 16, borderRadius: R.pill, backgroundColor: C.accent, justifyContent: "center" },
  renameText: { color: C.accentInk, fontSize: T.label, fontWeight: "700" },
  label: { color: C.text, fontSize: T.title, lineHeight: LH.title },
  hint: { color: C.faint, fontSize: T.note, lineHeight: LH.note },
  action: { minHeight: TAP + 8, paddingHorizontal: 16, paddingVertical: 10, justifyContent: "center" },
  actionText: { color: C.text, fontSize: T.title, lineHeight: LH.title },
  done: { minHeight: TAP + 8, borderRadius: R.card, backgroundColor: C.raised, alignItems: "center", justifyContent: "center", paddingVertical: 10 },
  doneText: { color: C.text, fontSize: T.title, lineHeight: LH.title, fontWeight: "600" },
});
