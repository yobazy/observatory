// A project's settings on the phone (S95), from Settings › Projects and its
// ⋯ on the Projects tab: the desktop's Settings › Projects page's rows
// (description, permissions, care, keep threads to it, checks, budget, where
// tasks run, the branch new work starts from, push after every turn, keep
// main up to date, the run command, shared files) and Hidden. A project on
// two machines has a machine switch at the top: each keeps its own. Each
// row says where its value comes from, this project or the default.
import { UNDER_BAR } from "@/components/TabPage";
import { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fromWords, PROJECT_GROUPS, projectValue, type Choice, type PageRow } from "@shared/nebula/settingsPages";
import { changeProject, loadMachine, useMachineSettings } from "@/nebula/machineSettings";
import { conn } from "@/nebula/conns";
import { useProjectGroups } from "@/nebula/fleet";
import { useApp } from "@/nebula/store";
import { isOnline } from "@shared/hub/fleet";
import { ChoiceSheet, InfoRow, OpenRow, RowGroup, RowLine, rowStyles, Segments, SwitchRow, TextSheet } from "@/components/SettingRows";
import { ProjectMark } from "@/components/ProjectMark";
import { Empty } from "@/components/Empty";
import { C, LH, T } from "@/theme";
import { Reaching } from "@/components/Reaching";

export default function ProjectSettings() {
  const { key, host } = useLocalSearchParams<{ key: string; host?: string }>();
  const group = useProjectGroups().find((g) => g.key === key);
  const insets = useSafeAreaInsets();
  const [hostId, setHostId] = useState(host ?? "");
  const at = group?.locations.find((l) => l.hostId === hostId) ?? group?.locations[0];
  const live = useApp((s) => (at ? s.live[at.hostId] : undefined));
  const reached = isOnline(live);
  const m = useMachineSettings()[at?.hostId ?? ""];
  const repo = at ? (live?.world.projects[at.projectId]?.repo_path ?? at.path) : "";
  const [editing, setEditing] = useState<PageRow | null>(null);
  const [picking, setPicking] = useState<PageRow | null>(null);
  const [branches, setBranches] = useState<string[]>([]);
  const [pulling, setPulling] = useState(false);

  const load = useCallback(() => (at ? loadMachine(at.hostId) : Promise.resolve()), [at?.hostId]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  useEffect(() => {
    if (reached) void load();
  }, [reached, load]);
  // Start new work from: its branches, read when the choice opens.
  useEffect(() => {
    if (picking?.id !== "project-base" || !at || !reached) return;
    void conn(at.hostId)
      .invoke<string[]>("local_branches", { repo })
      .then(setBranches, () => setBranches([]));
  }, [picking?.id, at?.hostId, repo, reached]); // eslint-disable-line react-hooks/exhaustive-deps

  // Some machine still to answer may have it.
  const loaded = useApp((s) => s.hosts.every((h) => s.live[h.id]?.world.loaded));
  // Its name by the link, till a machine says more.
  const named = <Stack.Screen options={{ title: key?.split(/[/:]/).pop() || "Project" }} />;
  if (!group || !at) return <>{named}{loaded ? <Empty title="Not found" body="That project isn't on a paired machine any more." /> : <Reaching rows={5} label="Connecting" />}</>;
  const hosts = [...new Map(group.locations.map((l) => [l.hostId, l])).values()];
  const ready = reached && !!m;
  const v = (id: string) => (m ? projectValue(id, m, repo) : null);
  const set = (id: string, value: string) => void changeProject(at.hostId, repo, id, value);
  const choicesOf = (r: PageRow): Choice[] =>
    r.id === "project-base"
      ? [{ id: "default", label: `Default (${v(r.id)?.from === "default" ? v(r.id)?.shown : "Settings' base, else origin's default"})` }, ...branches.map((b) => ({ id: b, label: b }))]
      : (r.choices ?? []);

  return (
    <ScrollView {...UNDER_BAR}
      contentContainerStyle={[rowStyles.page, { paddingBottom: insets.bottom + 40 }]}
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={C.muted}
          onRefresh={async () => {
            setPulling(true);
            await load();
            setPulling(false);
          }}
        />
      }
    >
      <Stack.Screen options={{ title: group.name }} />
      <View style={styles.head}>
        <ProjectMark name={group.name} places={group.locations.map((l) => ({ hostId: l.hostId, path: l.path }))} size={28} />
        <Text style={[styles.path, { flex: 1 }]}>{repo.replace(/^\/(Users|home)\/[^/]+/, "~")}</Text>
      </View>
      {hosts.length > 1 ? (
        <View style={{ gap: 6 }}>
          <Segments label="Machine" choices={hosts.map((l) => ({ id: l.hostId, label: l.hostName }))} current={at.hostId} onPick={setHostId} />
        </View>
      ) : null}
      {!reached ? <Text style={styles.warn}>{at.hostName} isn't reached. Its settings show once it is.</Text> : !m ? <Text style={rowStyles.lead}>Reading {at.hostName}'s settings…</Text> : null}
      {PROJECT_GROUPS.map((g) => (
        <RowGroup key={g.title} title={g.title}>
          {g.rows.map((r, i) => {
            const val = v(r.id);
            const shown = val ? (r.kind === "text" || r.kind === "lines" || r.kind === "money" || r.kind === "list" ? val.shown : fromWords(val)) : "—";
            return (
              <View key={r.id}>
                {i > 0 && <RowLine />}
                {r.kind === "list" ? (
                  <InfoRow label={r.label} value={shown} note={null} />
                ) : r.kind === "switch" ? (
                  <SwitchRow label={r.label} value={shown} on={val?.value === "on"} disabled={!ready} onChange={(on) => set(r.id, on ? "on" : "off")} />
                ) : (
                  <OpenRow label={r.label} value={shown} disabled={!ready} onPress={() => (r.kind === "choice" ? setPicking(r) : setEditing(r))} />
                )}
              </View>
            );
          })}
        </RowGroup>
      ))}
      <ChoiceSheet
        open={!!picking}
        title={picking?.label ?? ""}
        choices={picking ? choicesOf(picking) : []}
        current={picking ? (v(picking.id)?.value ?? null) : null}
        onPick={(id) => picking && set(picking.id, id)}
        onClose={() => setPicking(null)}
      >
        {picking?.hint ? <Text style={[rowStyles.lead, { marginBottom: 10 }]}>{picking.hint}</Text> : null}
      </ChoiceSheet>
      <TextSheet
        open={!!editing}
        title={editing?.label ?? ""}
        value={editing ? (v(editing.id)?.value ?? "") : ""}
        hint={editing?.hint}
        lines={editing?.kind === "text" && editing.id === "project-run" ? undefined : editing?.kind === "money" ? undefined : 4}
        placeholder={editing?.id === "project-run" ? "npm run dev" : editing?.id === "project-budget" ? "20" : undefined}
        keyboard={editing?.kind === "money" ? "decimal-pad" : "default"}
        onSave={(text) => void (editing && set(editing.id, text))}
        onClose={() => setEditing(null)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 4 },
  path: { color: C.faint, fontSize: T.note, lineHeight: LH.note },
  warn: { color: C.amber, fontSize: T.small, lineHeight: LH.small, paddingHorizontal: 4 },
});
