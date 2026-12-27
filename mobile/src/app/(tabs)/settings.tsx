// Settings (S75), the fourth tab: Machines (the paired machines as Orca's
// host list, each with whether it's reached; ⋯ opens a terminal on it (S71:
// in its first project's main checkout, since nebula keeps every terminal in
// a checkout), renames it, changes its address (the same machine at another
// address; the pairing stays) or removes it from this phone; ＋ pairs
// another), Notifications (each machine's on or off, and a test buzz; S98:
// quiet hours, check-ins and the morning brief, on their own page), Usage
// (S83: the plan limits' line, opening the meters that were a tab), Threads
// and projects (S95: Thread defaults and each project's page), Assistant (S97:
// the machine it lives on, or off), and App
// (its version, what it's running, Check for updates, and the workflow
// metrics, S79; Celebrations, S82; Report a bug, BugReport.tsx), and Appearance (the desktop's themes). A machine on an older Observatory says
// so on its row, with how to update it (olderServer.ts). (The edit sheet waits for the menu's to
// close: iOS shows one modal at a time.) Calm-down round 1: rows as iOS
// Settings draws them, each with a small coloured tile (icons/), what
// they're set to on the right, and no sentence under each: a machine's
// address is in its sheet, what a switch does behind its (i).
import { memo, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TabHeader } from "@/components/TabHeader";
import { TAB_BAR_HEIGHT } from "@/components/TabBar";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { formatAddress, parseAddress } from "@/api/address";
import { removeHost, updateHost, type Host } from "@/api/hosts";
import { hostsChanged } from "@/nebula/boot";
import { online, useApp, type HostLive } from "@/nebula/store";
import { Sheet } from "@/components/Sheet";
import { AppUpdate } from "@/components/AppUpdate";
import { reportBug } from "@/components/BugReport";
import { MetricsSetting } from "@/components/MetricsSetting";
import { WeekRow } from "@/components/WeekLine";
import { CelebrationsSetting } from "@/components/CelebrationsSetting";
import { UsageRow } from "@/components/UsageLine";
import { SessionsSetting } from "@/components/Health";
import { AssistantSetting } from "@/components/AssistantSetting";
import { ThemeSetting } from "@/components/ThemeSetting";
import { ToTop } from "@/lib/toTop";
import { haptic } from "@/lib/haptics";
import { IconLine, IconRow, Toggle } from "@/components/SettingRows";
import { TINT } from "@/components/icons";
import { disablePush, enablePush, turnOffPush } from "@/push/push";
import { testApns } from "@/api/api";
import { errText } from "@/nebula/client";
import { toast } from "@/nebula/toast";
import { olderServer, olderWords, useRefusals } from "@/nebula/olderServer";
import { machineShellProject } from "@/nebula/shell";
import { openShellAt } from "@/nebula/shellNav";
import type { SheetAction } from "@/components/Sheet";
import { C, LH, R, SECTION, T, TAP } from "@/theme";
import { Glyph } from "@/components/icons";
import { Button } from "@/components/Button";
import { EDGE } from "@/lib/edge";

/** The router hands a tab new props whenever which one is in front moves:
 *  nothing here goes by them, so none of the page is drawn again for it. */
export default function SettingsTab() {
  return <Hosts />;
}

const Hosts = memo(function Hosts() {
  const hosts = useApp((s) => s.hosts);
  // How each machine is reached, and nothing else it sends.
  const says = useApp((s) => JSON.stringify(s.hosts.map((h) => [h.id, s.live[h.id] ? { socket: s.live[h.id].socket, link: s.live[h.id].world.link.state, hello: s.live[h.id].hello } : null])));
  const live = useMemo(() => Object.fromEntries(JSON.parse(says) as [string, Pick<HostLive, "socket" | "hello"> & { link: string } | null][]), [says]);
  const [menu, setMenu] = useState<Host | null>(null);
  const [removing, setRemoving] = useState<Host | null>(null);
  const [editing, setEditing] = useState<Host | null>(null);
  // Where Terminal would open on the machine whose sheet is up.
  const upNow = useApp((s) => !!menu && online(s, menu.id));
  const shell = useApp((s) => (menu && s.live[menu.id] ? machineShellProject(s.live[menu.id].world) : null));
  const insets = useSafeAreaInsets();
  useRefusals();
  const page = useRef<ComponentRef<typeof ScrollView>>(null);

  /** Terminal, said where it opens. */
  const terminal = (h: Host): SheetAction => {
    const p = shell;
    const open = () => {
      // Out of this sheet, then the terminal.
      setTimeout(() => void openShellAt({ hostId: h.id, hostName: h.name, where: "machine" }), 350);
    };
    if (!upNow) return { label: "Terminal", detail: "not reached", onPress: () => toast(`Can't reach ${h.name} now`) };
    if (!p) return { label: "Terminal", detail: "needs a project", onPress: () => toast(`No projects on ${h.name} yet: a terminal opens in a project's folder. Add one first.`) };
    return { label: "Terminal", detail: `in ${p.name}`, onPress: open };
  };

  return (
    <ScrollView ref={page} style={{ paddingTop: insets.top }} contentContainerStyle={[styles.wrap, { paddingBottom: TAB_BAR_HEIGHT + 90 }]}>
      <ToTop list={page} />
      <View style={styles.head}>
        <TabHeader title="Settings" />
      </View>
      <Section title="Machines">
        {hosts.map((h, i) => {
          const l = live[h.id];
          const st = l?.socket;
          const up = st === "up" && l?.link === "connected";
          const state = st === "revoked" ? "Pair again" : st !== "up" ? (st === "connecting" ? "Connecting" : "Can't reach") : up ? "Online" : "nebula isn't answering";
          const dot = up ? C.done : st === "connecting" || st === "up" ? C.amber : C.error;
          const older = olderServer(h.id, l?.hello) ? olderWords(h.name) : null;
          return (
            <View key={h.id}>
              {i > 0 && <IconLine />}
              <IconRow
                icon="machine"
                tint={up ? TINT.blue : TINT.grey}
                label={h.name}
                sub={older ? older.title : null}
                a11y={`${h.name}, ${state}${older ? `. ${older.title}. ${older.how}` : ""}`}
                onPress={() => (st === "revoked" ? router.push("/pair") : setMenu(h))}
                right={
                  <View style={styles.state}>
                    <View style={[styles.dot, { backgroundColor: dot }]} />
                    <Text style={styles.stateText} numberOfLines={1}>
                      {state}
                    </Text>
                    <Glyph id="right" color={C.faint} size={13} />
                  </View>
                }
              />
            </View>
          );
        })}
        <IconLine />
        <IconRow icon="plus" tint={TINT.green} label="Pair a machine" tone={C.accent} onPress={() => router.push("/pair")} right={<></>} />
      </Section>

      <Section title="Notifications">
        {hosts.map((h, i) => (
          <View key={h.id}>
            {i > 0 && <IconLine />}
            <IconRow
              icon="notify"
              tint={TINT.red}
              label={h.name}
              value={!h.token ? "Not on the web build" : null}
              right={
                h.token ? (
                  <View style={styles.state}>
                    {h.push ? (
                      <Pressable
                        onPress={() =>
                          void testApns(h).then(
                            () => toast("Sent. It should buzz now."),
                            (e) => toast(errText(e)),
                          )
                        }
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={`Test a notification from ${h.name}`}
                        style={({ pressed }) => [styles.pill, pressed && { opacity: 0.6 }]}
                      >
                        <Text style={styles.pillText}>Test</Text>
                      </Pressable>
                    ) : null}
                    <Toggle on={!!h.push} label={`Notifications from ${h.name}`} onChange={() => void (h.push ? turnOffPush(h) : enablePush(h)).then(toast, (e) => toast(errText(e)))} />
                  </View>
                ) : (
                  <></>
                )
              }
            />
          </View>
        ))}
        <IconLine />
        {/* S98: when each machine pushes: quiet hours, check-ins, the brief. */}
        <IconRow icon="moon" tint={TINT.indigo} label="Quiet hours and check-ins" onPress={() => router.push("/notifications")} />
      </Section>

      {/* S97: the machine the assistant lives on, or off. */}
      <Section title="Assistant">
        <AssistantSetting />
      </Section>

      {/* S95: what every thread gets on each machine, and each project's own. */}
      <Section title="Threads and projects">
        <IconRow icon="list" tint={TINT.purple} label="Thread defaults" onPress={() => router.push("/every")} />
        <IconLine />
        <IconRow icon="stack" tint={TINT.teal} label="Projects" onPress={() => router.push("/projects-settings")} />
      </Section>

      {/* The desktop's themes, in Dark, Black or Light. */}
      <Section title="Appearance">
        <ThemeSetting />
      </Section>

      <Section title="Usage">
        <UsageRow />
      </Section>

      <Section title="Sessions">
        <SessionsSetting />
      </Section>

      <Section title="App">
        <AppUpdate />
        <IconLine />
        <MetricsSetting />
        <IconLine />
        <WeekRow />
        <IconLine />
        <CelebrationsSetting />
        <IconLine />
        {/* As a screenshot does, without one: a bug thread in observatory. */}
        <IconRow icon="bug" tint={TINT.red} label="Report a bug" onPress={reportBug} />
      </Section>

      <Sheet
        open={!!menu}
        title={menu ? `${menu.name} · ${menu.sameOrigin ? "same origin (dev only)" : menu.address}` : undefined}
        onClose={() => setMenu(null)}
        groups={
          menu
            ? [
                [terminal(menu)],
                [{ label: "Edit name and address", onPress: () => setTimeout(() => setEditing(menu), 350) }],
                [
                  {
                    label: "Remove from this phone",
                    destructive: true,
                    onPress: () => setTimeout(() => setRemoving(menu), 350),
                  },
                ],
              ]
            : []
        }
      >
        {/* On an older Observatory: how to update it, which the row only names. */}
        {menu && olderServer(menu.id, live[menu.id]?.hello) ? (
          <View style={styles.older} accessible accessibilityLabel={`${olderWords(menu.name).title}. ${olderWords(menu.name).how}`}>
            <Text style={styles.olderTitle}>{olderWords(menu.name).title}</Text>
            <Text style={styles.olderHow}>{olderWords(menu.name).how}</Text>
          </View>
        ) : null}
      </Sheet>
      <Sheet
        open={!!removing}
        title={removing ? `Remove ${removing.name} from this phone?` : undefined}
        onClose={() => setRemoving(null)}
        groups={
          removing
            ? [
                [
                  {
                    label: "Remove",
                    destructive: true,
                    onPress: () => {
                      // Gone here at once; its notifications stop when it's reached.
                      void disablePush(removing);
                      void removeHost(removing.id).then(hostsChanged);
                    },
                  },
                ],
              ]
            : []
        }
      >
        <View style={styles.older}>
          <Text style={styles.olderHow}>Its threads leave this phone. Pairing it again needs a new code from it.</Text>
        </View>
      </Sheet>
      {editing && <EditHost host={editing} onClose={() => setEditing(null)} />}
    </ScrollView>
  );
});

/** A heading and its card of rows. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <Text style={styles.section} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.group}>{children}</View>
    </>
  );
}

function EditHost({ host, onClose }: { host: Host; onClose(): void }) {
  const [name, setName] = useState(host.name);
  const [address, setAddress] = useState(host.address);
  const keepPort = Number(host.address.split(":")[1]) || undefined;
  const parsed = host.sameOrigin ? null : parseAddress(address, keepPort);
  const ok = !!name.trim() && (host.sameOrigin || !!parsed);
  const save = async () => {
    if (!ok) return;
    haptic.ok();
    hostsChanged(await updateHost(host.id, { name: name.trim(), ...(parsed ? { address: formatAddress(parsed) } : {}) }));
    onClose();
  };
  return (
    <Sheet open title="Edit machine" onClose={onClose}>
      <View style={styles.group}>
        <TextInput value={name} onChangeText={setName} style={styles.input} placeholder="Name" placeholderTextColor={C.faint} accessibilityLabel="Name" />
        {!host.sameOrigin && (
          <>
            <View style={styles.line} />
            <TextInput
              value={address}
              onChangeText={setAddress}
              style={styles.input}
              placeholder="host:port"
              placeholderTextColor={C.faint}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              accessibilityLabel="Address"
            />
          </>
        )}
      </View>
      <Text style={styles.hint}>Changing the address only changes where this phone connects. It stays paired.</Text>
      <Button label="Save" disabled={!ok} onPress={() => void save()} style={{ marginBottom: 6 }} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  section: { ...SECTION, paddingHorizontal: 4, marginTop: 14, marginBottom: -6 },
  pill: { backgroundColor: C.raised, borderRadius: R.pill, paddingHorizontal: 12, paddingVertical: 6 },
  pillText: { color: C.accent, fontSize: T.small, fontWeight: "600" },
  // The title sits where the other tabs have it.
  head: { marginBottom: -8 },
  wrap: { paddingHorizontal: 16, gap: 14 },
  group: { ...EDGE, backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  state: { flexDirection: "row", alignItems: "center", gap: 7, flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  stateText: { color: C.muted, fontSize: T.label, flexShrink: 1 },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 16 },
  input: { color: C.text, fontSize: T.title, paddingHorizontal: 16, minHeight: TAP + 6 },
  older: { backgroundColor: C.raised, borderRadius: R.card, padding: 14, gap: 4, marginBottom: 10 },
  olderTitle: { color: C.amber, fontSize: T.small, fontWeight: "700" },
  olderHow: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  hint: { color: C.faint, fontSize: T.note, marginVertical: 10, paddingHorizontal: 4 },
});
