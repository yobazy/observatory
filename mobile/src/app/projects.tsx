// Projects (S69): every project across the paired machines, one row each
// however many machines have it, as Orca shows a project's hosts. Its
// locations are chips, the current machine first, one that isn't reached
// greyed; a tap opens the project on Home on that machine (switching to it).
// ⋯ opens a terminal on one of its machines in its main checkout (S71), adds
// it to another machine (S68's clone, prefilled with its origin) or removes
// it from this one. Pull down to ask the machines for origins again.
import { useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getApp, setApp, useApp } from "@/nebula/store";
import { switchHost } from "@/nebula/boot";
import { errText, request } from "@/nebula/client";
import { forgetOrigins, useMachines, useProjectGroups } from "@/nebula/fleet";
import type { Location, ProjectGroup } from "@/nebula/projectGroups";
import { needsYou } from "@/nebula/home";
import type { World } from "@/nebula/reducer";
import { Sheet, type SheetAction } from "@/components/Sheet";
import { toast } from "@/nebula/toast";
import { openShellAt } from "@/nebula/shellNav";
import { haptic } from "@/lib/haptics";
import { C, R } from "@/theme";

type Open = { kind: "menu"; group: ProjectGroup } | { kind: "where"; group: ProjectGroup } | { kind: "remove"; group: ProjectGroup; at: Location };

/** How many of a project's threads wait on you, on one machine. */
function waitingIn(world: World | undefined, projectId: string): number {
  if (!world) return 0;
  const trees = new Set(Object.values(world.worktrees).filter((w) => w.project_id === projectId).map((w) => w.id));
  return Object.values(world.agents).filter((a) => trees.has(a.worktree_id) && needsYou(a)).length;
}

/** Open the project on Home on its machine, switching to it first. */
async function openAt(at: Location) {
  const host = getApp().hosts.find((h) => h.id === at.hostId);
  if (!host) return;
  if (!at.current) {
    if (!at.online) return void toast(`Can't reach ${at.hostName} now`);
    await switchHost(host);
  }
  haptic.tap();
  setApp({ focus: { id: at.projectId, note: at.current ? "Here" : `On ${at.hostName}` } });
  router.dismissTo("/");
}

export default function Projects() {
  const insets = useSafeAreaInsets();
  const groups = useProjectGroups();
  const machines = useMachines();
  const hosts = useApp((s) => s.hosts);
  const [open, setOpen] = useState<Open | null>(null);
  const [pulling, setPulling] = useState(false);
  const worlds = useMemo(() => new Map(machines.map((m) => [m.hostId, m.world])), [machines]);
  const away = machines.filter((m) => !m.online);
  const later = (next: Open) => setTimeout(() => setOpen(next), 350);

  /** The paired machines this project isn't on yet. */
  const elsewhere = (g: ProjectGroup) => hosts.filter((h) => !g.locations.some((l) => l.hostId === h.id));

  const addOn = async (g: ProjectGroup, hostId: string) => {
    const host = hosts.find((h) => h.id === hostId);
    if (!host || !g.source) return;
    if (host.id !== getApp().host?.id) await switchHost(host);
    router.push({ pathname: "/add", params: { clone: g.source } });
  };

  const menu = (g: ProjectGroup): SheetAction[][] => {
    const here = g.locations.find((l) => l.current);
    const others = elsewhere(g);
    return [
      g.locations.map((l) => ({
        label: `Terminal on ${l.hostName}${g.locations.filter((o) => o.hostId === l.hostId).length > 1 ? ` (${l.name})` : ""}`,
        detail: l.online ? undefined : "not reached",
        onPress: () =>
          l.online ? void openShellAt({ hostId: l.hostId, hostName: l.hostName, where: { project: l.projectId } }) : toast(`Can't reach ${l.hostName} now`),
      })),
      g.source && others.length
        ? [
            {
              label: "Add to another machine…",
              detail: others.length === 1 ? others[0].name : undefined,
              onPress: () => (others.length === 1 ? void addOn(g, others[0].id) : later({ kind: "where", group: g })),
            },
          ]
        : [],
      here ? [{ label: `Remove from ${here.hostName}`, destructive: true, onPress: () => later({ kind: "remove", group: g, at: here }) }] : [],
    ];
  };

  const remove = async (at: Location) => {
    try {
      await request("RemoveProject", { id: at.projectId });
      haptic.ok();
      toast(`Removed ${at.name} from ${at.hostName}`);
    } catch (e) {
      haptic.warn();
      toast(errText(e));
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={[styles.wrap, { paddingBottom: insets.bottom + 24 }]}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            refreshing={pulling}
            tintColor={C.muted}
            onRefresh={() => {
              setPulling(true);
              forgetOrigins();
              setTimeout(() => setPulling(false), 600);
            }}
          />
        }
      >
        {groups.map((g) => (
          <View key={g.key} style={styles.card}>
            <View style={styles.head}>
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {g.name}
                </Text>
                <Text style={styles.detail} numberOfLines={1}>
                  {g.detail}
                </Text>
              </View>
              <Pressable hitSlop={10} onPress={() => setOpen({ kind: "menu", group: g })} accessibilityLabel={`${g.name}: actions`} style={styles.more}>
                <Text style={styles.moreText}>⋯</Text>
              </Pressable>
            </View>
            <View style={styles.chips} accessibilityLabel={`On ${g.locations.map((l) => l.hostName).join(" and ")}`}>
              {g.locations.map((l) => {
                const waiting = waitingIn(worlds.get(l.hostId), l.projectId);
                return (
                  <Pressable
                    key={`${l.hostId}-${l.projectId}`}
                    onPress={() => void openAt(l)}
                    accessibilityRole="button"
                    accessibilityLabel={`Open on ${l.hostName}${l.online ? "" : ", not reached"}`}
                    style={({ pressed }) => [styles.chip, l.current && styles.here, !l.online && styles.off, pressed && { opacity: 0.7 }]}
                  >
                    <View style={[styles.dot, { backgroundColor: l.online ? C.done : C.idle }]} />
                    <Text style={[styles.chipText, !l.online && { color: C.faint }]} numberOfLines={1}>
                      {l.hostName}
                    </Text>
                    {waiting ? <Text style={styles.badge}>{waiting}</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
        {!groups.length ? <Text style={styles.none}>No projects on your machines yet.</Text> : null}
        {away.length ? (
          <Text style={styles.note}>
            {away.map((m) => m.name).join(" and ")} {away.length === 1 ? "isn't" : "aren't"} reached now, so {away.length === 1 ? "its" : "their"} projects are as last seen.
          </Text>
        ) : null}
        <Pressable onPress={() => router.push("/add")} style={({ pressed }) => [styles.add, pressed && { backgroundColor: C.press }]} accessibilityRole="button">
          <Text style={styles.addText}>Add a project</Text>
        </Pressable>
      </ScrollView>
      <Sheet open={open?.kind === "menu"} title={open?.group.name} onClose={() => setOpen(null)} groups={open?.kind === "menu" ? menu(open.group) : []} />
      <Sheet
        open={open?.kind === "where"}
        title={open ? `Add ${open.group.name} to` : undefined}
        onClose={() => setOpen(null)}
        groups={open?.kind === "where" ? [elsewhere(open.group).map((h) => ({ label: h.name, onPress: () => void addOn(open.group, h.id) }))] : []}
      />
      <Sheet
        open={open?.kind === "remove"}
        title={open?.kind === "remove" ? `Remove ${open.at.name} from ${open.at.hostName}?` : undefined}
        onClose={() => setOpen(null)}
        groups={open?.kind === "remove" ? [[{ label: "Remove", destructive: true, onPress: () => void remove(open.at) }]] : []}
      >
        {open?.kind === "remove" ? (
          <Text style={styles.ask}>Its folder stays where it is, and its threads go with it. You can add the folder again later.</Text>
        ) : null}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, gap: 12 },
  card: { backgroundColor: C.panel, borderRadius: R.card, padding: 14, gap: 10 },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { color: C.text, fontSize: 17, fontWeight: "600" },
  detail: { color: C.faint, fontSize: 13, marginTop: 2 },
  more: { paddingHorizontal: 6 },
  moreText: { color: C.muted, fontSize: 22 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { flexDirection: "row", alignItems: "center", gap: 7, borderRadius: R.pill, backgroundColor: C.raised, paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderColor: C.raised },
  here: { borderColor: C.accent },
  off: { opacity: 0.55 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  chipText: { color: C.text, fontSize: 15 },
  badge: { color: C.accentInk, backgroundColor: C.waiting, fontSize: 12, fontWeight: "700", borderRadius: 9, overflow: "hidden", minWidth: 18, textAlign: "center", paddingHorizontal: 5 },
  none: { color: C.faint, fontSize: 15, paddingHorizontal: 4 },
  note: { color: C.faint, fontSize: 13, lineHeight: 18, paddingHorizontal: 4 },
  add: { backgroundColor: C.panel, borderRadius: R.card, minHeight: 52, justifyContent: "center", paddingHorizontal: 16 },
  addText: { color: C.accent, fontSize: 17 },
  ask: { color: C.text, fontSize: 16, lineHeight: 22, paddingHorizontal: 6, marginBottom: 14 },
});
