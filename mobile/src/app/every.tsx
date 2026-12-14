// Settings › Every thread (S95): the defaults each machine gives its
// threads, as the desktop's Settings has them: permissions and care for a
// project that sets neither, keeping main up to date, compacting idle Claude
// threads, continuing after a usage limit, closing safe threads after a
// day, and parking idle ones. One row each: one value when the machines
// agree, "pc: Careful · Mac: Standard" when not. A change goes to every
// machine reached; one that isn't says it's out of step.
import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { across, rowById, type PageRow } from "@shared/nebula/settingsPages";
import { changeEvery, loadMachines, useMachineSettings } from "@/nebula/machineSettings";
import { useApp } from "@/nebula/store";
import { isOnline } from "@shared/hub/fleet";
import { ChoiceSheet, OpenRow, PageNote, RowGroup, RowLine, rowStyles, SwitchRow } from "@/components/SettingRows";
import { C } from "@/theme";

const GROUPS: { title: string; ids: string[]; note?: string }[] = [
  { title: "Projects without their own", ids: ["permissions-default", "care-default"], note: "A project can set its own on its page, under Settings › Projects." },
  { title: "Main branch", ids: ["main-sync-default"] },
  { title: "Sessions", ids: ["idle-compaction", "auto-continue"] },
  { title: "Finished and idle threads", ids: ["auto-close", "park-on", "park-days"] },
];

/** A group's (i): what each of its rows does, then the group's own note. */
const groupNote = (g: (typeof GROUPS)[number]) =>
  [
    ...g.ids.map((id) => {
      const r = rowById(id)!;
      return r.hint ? `${r.label}: ${r.hint}` : null;
    }),
    g.note,
  ]
    .filter(Boolean)
    .join("\n\n") || undefined;

export default function EveryThread() {
  const hosts = useApp((s) => s.hosts);
  const live = useApp((s) => s.live);
  const all = useMachineSettings();
  const insets = useSafeAreaInsets();
  const [picking, setPicking] = useState<PageRow | null>(null);
  const [pulling, setPulling] = useState(false);
  const ids = hosts.map((h) => h.id).join(",");
  const load = useCallback(() => loadMachines(ids ? ids.split(",") : []), [ids]);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  const machines = hosts.map((h) => ({ name: h.name, m: isOnline(live[h.id]) ? (all[h.id] ?? null) : null }));
  const at = (id: string) => across(id, machines);
  // Not reached: said once, at the top. A machine reached that doesn't have
  // a setting (an older serve): said on its row.
  const away = machines.filter((x) => !x.m).map((x) => x.name);
  const missingNote = (missing: string[]) => {
    const older = missing.filter((n) => !away.includes(n));
    return older.length ? `${older.join(" and ")} ${older.length === 1 ? "doesn't" : "don't"} have this yet: ${older.length === 1 ? "it needs" : "they need"} a newer Observatory.` : null;
  };

  return (
    <ScrollView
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
      <PageNote title="Goes to every machine" text="Each machine keeps its own. A change here goes to every machine that's reached." />
      {/* Not reached: said once, here, not on every row. */}
      {away.length ? (
        <Text style={[rowStyles.lead, { color: C.amber }]}>
          {away.length === hosts.length
            ? `Not reached: ${away.join(" and ")}. These show once ${away.length === 1 ? "it is" : "they are"}.`
            : `${away.join(" and ")} ${away.length === 1 ? "isn't" : "aren't"} reached: a change here won't reach ${away.length === 1 ? "it" : "them"} until changed there.`}
        </Text>
      ) : null}
      {GROUPS.map((g) => (
        <RowGroup key={g.title} title={g.title} note={groupNote(g)}>
          {g.ids.map((id, i) => {
            const r = rowById(id)!;
            const a = at(id);
            const none = a.missing.length === hosts.length;
            return (
              <View key={id}>
                {i > 0 && <RowLine />}
                {r.kind === "switch" ? (
                  <SwitchRow
                    label={r.label}
                    value={none || a.value ? null : a.text}
                    note={missingNote(a.missing)}
                    on={a.value === "on"}
                    disabled={none}
                    onChange={(on) => void changeEvery(id, on ? "on" : "off")}
                  />
                ) : (
                  <OpenRow label={r.label} value={none ? null : a.text} note={missingNote(a.missing)} disabled={none} onPress={() => setPicking(r)} />
                )}
              </View>
            );
          })}
        </RowGroup>
      ))}
      <ChoiceSheet
        open={!!picking}
        title={picking ? `${picking.label}${hosts.length > 1 ? " on every machine" : ""}` : ""}
        choices={picking?.choices ?? []}
        current={picking ? at(picking.id).value : null}
        onPick={(v) => picking && void changeEvery(picking.id, v)}
        onClose={() => setPicking(null)}
      >
        {picking?.hint ? <Text style={[rowStyles.lead, { marginBottom: 10 }]}>{picking.hint}</Text> : null}
      </ChoiceSheet>
    </ScrollView>
  );
}
