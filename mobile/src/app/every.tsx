// Settings › Every thread (S95): the defaults each machine gives its
// threads, as the desktop's Settings has them: permissions and care for a
// project that sets neither, keeping main up to date, compacting idle Claude
// threads, continuing after a usage limit, closing safe threads after a
// day, and parking idle ones. One row each: one value when the machines
// agree, "pc: Careful · Mac: Standard" when not. A change goes to every
// machine reached; one that isn't says it's out of step.
import { UNDER_BAR } from "@/components/TabPage";
import { useCallback, useMemo, useState } from "react";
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

/** The phone's one name for a setting, the same on Settings, here and a
 *  thread's sheet (the desktop names them its own way). */
const SAID: Record<string, string> = { "idle-compaction": "Compact while idle", "auto-continue": "Continue after a limit" };
const labelOf = (r: PageRow) => SAID[r.id] ?? r.label;

/** A group's (i): what each of its rows does, then the group's own note. */
const groupNote = (g: (typeof GROUPS)[number]) =>
  [
    ...g.ids.map((id) => {
      const r = rowById(id)!;
      return r.hint ? `${labelOf(r)}: ${r.hint}` : null;
    }),
    g.note,
  ]
    .filter(Boolean)
    .join("\n\n") || undefined;

export default function EveryThread() {
  const hosts = useApp((s) => s.hosts);
  // Which are reached, and nothing else a machine sends.
  const reached = useApp((s) => s.hosts.filter((h) => isOnline(s.live[h.id])).map((h) => h.id).join("\n"));
  const online = useMemo(() => new Set(reached.split("\n")), [reached]);
  const all = useMachineSettings();
  const insets = useSafeAreaInsets();
  const [picking, setPicking] = useState<PageRow | null>(null);
  const [pulling, setPulling] = useState(false);
  /** Until the first read is back: "Reading…", never "Not reached". */
  const [reading, setReading] = useState(true);
  // Read again whenever a machine comes up: a read before its socket is up
  // gets nothing, and would leave "Couldn't read" standing.
  const up = hosts
    .filter((h) => online.has(h.id))
    .map((h) => h.id)
    .join(",");
  const load = useCallback(() => {
    setReading(true);
    return loadMachines(up ? up.split(",") : []).finally(() => setReading(false));
  }, [up]);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  const machines = hosts.map((h) => ({ name: h.name, online: online.has(h.id), m: online.has(h.id) ? (all[h.id] ?? null) : null }));
  const at = (id: string) => across(id, machines);
  // Said once, at the top: a machine not reached (its socket is down), one
  // whose settings are on their way, one reached that sent none. A machine
  // reached that lacks one setting (an older serve): said on its row.
  const away = machines.filter((x) => !x.online).map((x) => x.name);
  const waiting = machines.filter((x) => x.online && !x.m).map((x) => x.name);
  const missingNote = (missing: string[]) => {
    const older = missing.filter((n) => !away.includes(n) && !waiting.includes(n));
    return older.length ? `${older.join(" and ")} ${older.length === 1 ? "doesn't" : "don't"} have this yet: ${older.length === 1 ? "it needs" : "they need"} a newer Observatory.` : null;
  };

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
      <PageNote title="Goes to every machine" text="Each machine keeps its own. A change here goes to every machine that's reached." />
      {/* Not reached: said once, here, not on every row. */}
      {away.length ? (
        <Text style={[rowStyles.lead, { color: C.amber }]}>
          {away.length === hosts.length
            ? `Not reached: ${away.join(" and ")}. These show once ${away.length === 1 ? "it is" : "they are"}.`
            : `${away.join(" and ")} ${away.length === 1 ? "isn't" : "aren't"} reached: a change here won't reach ${away.length === 1 ? "it" : "them"} until changed there.`}
        </Text>
      ) : null}
      {waiting.length ? (
        <Text style={[rowStyles.lead, !reading && { color: C.amber }]}>
          {reading ? `Reading ${waiting.join(" and ")}'s settings…` : `Couldn't read ${waiting.join(" and ")}'s settings. Pull down to try again.`}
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
                    label={labelOf(r)}
                    value={none || a.value ? null : a.text}
                    note={missingNote(a.missing)}
                    on={a.value === "on"}
                    disabled={none}
                    onChange={(on) => void changeEvery(id, on ? "on" : "off")}
                  />
                ) : (
                  <OpenRow label={labelOf(r)} value={none ? null : a.text} note={missingNote(a.missing)} disabled={none} onPress={() => setPicking(r)} />
                )}
              </View>
            );
          })}
        </RowGroup>
      ))}
      <ChoiceSheet
        open={!!picking}
        title={picking ? `${labelOf(picking)}${hosts.length > 1 ? " on every machine" : ""}` : ""}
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
