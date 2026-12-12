// The paired machines, as Orca's host list: each with whether it's reached
// (S75: every one is connected at once, so there's nothing to switch to); a
// tap or ⋯ opens its actions: a terminal on it (S71: in its first project's main checkout, since
// nebula keeps every terminal in a checkout), rename it, change its address
// (the same machine at another address; the pairing stays) or remove it from
// this phone. The fourth tab (S75); ＋ pairs another. (The edit sheet waits
// for the menu's to close: iOS shows one modal at a time.)
import { useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TabHeader } from "@/components/TabHeader";
import { TAB_BAR_HEIGHT } from "@/components/TabBar";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { formatAddress, parseAddress } from "@/api/address";
import { removeHost, updateHost, type Host } from "@/api/hosts";
import { hostsChanged } from "@/nebula/boot";
import { useApp } from "@/nebula/store";
import { Sheet } from "@/components/Sheet";
import { AppUpdate } from "@/components/AppUpdate";
import { haptic } from "@/lib/haptics";
import { disablePush, enablePush } from "@/push/push";
import { testApns } from "@/api/api";
import { errText } from "@/nebula/client";
import { toast } from "@/nebula/toast";
import { useMachines } from "@/nebula/fleet";
import { machineShellProject } from "@/nebula/shell";
import { openShellAt } from "@/nebula/shellNav";
import type { SheetAction } from "@/components/Sheet";
import { C, R } from "@/theme";

export default function Hosts() {
  const hosts = useApp((s) => s.hosts);
  const live = useApp((s) => s.live);
  const [menu, setMenu] = useState<Host | null>(null);
  const [editing, setEditing] = useState<Host | null>(null);
  const machines = useMachines();
  const insets = useSafeAreaInsets();

  /** Terminal, said where it opens. */
  const terminal = (h: Host): SheetAction => {
    const m = machines.find((x) => x.hostId === h.id);
    const p = m ? machineShellProject(m.world) : null;
    const open = () => {
      // Out of this sheet, then the terminal.
      setTimeout(() => void openShellAt({ hostId: h.id, hostName: h.name, where: "machine" }), 350);
    };
    if (!m?.online) return { label: "Terminal", detail: "not reached", onPress: () => toast(`Can't reach ${h.name} now`) };
    if (!p) return { label: "Terminal", detail: "needs a project", onPress: () => toast(`No projects on ${h.name} yet: a terminal opens in a project's folder. Add one first.`) };
    return { label: "Terminal", detail: `in ${p.name}`, onPress: open };
  };

  return (
    <ScrollView style={{ paddingTop: insets.top }} contentContainerStyle={[styles.wrap, { paddingBottom: TAB_BAR_HEIGHT + 90 }]}>
      <TabHeader title="Machines" />
      <View style={styles.group}>
        {hosts.map((h, i) => {
          const l = live[h.id];
          const st = l?.socket;
          const state =
            st === "revoked"
              ? "Removed this phone · pair again"
              : st !== "up"
                ? st === "connecting"
                  ? "Connecting"
                  : "Can't reach it"
                : l?.world.link.state === "connected"
                  ? "Connected"
                  : "nebula isn't answering";
          const dot = st === "up" && l?.world.link.state === "connected" ? C.done : st === "connecting" || st === "up" ? C.amber : C.error;
          return (
            <View key={h.id}>
              {i > 0 && <View style={styles.line} />}
              <View style={styles.row}>
                <Pressable
                  style={styles.main}
                  accessibilityRole="button"
                  accessibilityLabel={`${h.name}, ${state}`}
                  onPress={() => {
                    haptic.tap();
                    if (st === "revoked") router.push("/pair");
                    else setMenu(h);
                  }}
                >
                  <View style={[styles.dot, { backgroundColor: dot }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{h.name}</Text>
                    <Text style={styles.addr} numberOfLines={1}>
                      {state} · {h.sameOrigin ? "same origin (dev only)" : h.address}
                      {h.push ? " · notifications on" : ""}
                    </Text>
                  </View>
                </Pressable>
                <Pressable hitSlop={8} onPress={() => setMenu(h)} accessibilityLabel={`${h.name}: actions`} style={styles.more}>
                  <Text style={styles.moreText}>⋯</Text>
                </Pressable>
              </View>
            </View>
          );
        })}
      </View>
      <Pressable style={({ pressed }) => [styles.group, styles.add, pressed && { backgroundColor: C.press }]} onPress={() => router.push("/pair")} accessibilityRole="button">
        <Text style={styles.addText}>Pair another machine</Text>
      </Pressable>
      <AppUpdate />

      <Sheet
        open={!!menu}
        title={menu?.name}
        onClose={() => setMenu(null)}
        groups={
          menu
            ? [
                [terminal(menu)],
                [
                  { label: "Edit name and address", onPress: () => setTimeout(() => setEditing(menu), 350) },
                  ...(menu.token
                    ? [
                        menu.push
                          ? { label: "Send a test notification", onPress: () => void testApns(menu).then(() => toast("Sent. It should buzz now."), (e) => toast(errText(e))) }
                          : { label: "Turn on notifications", onPress: () => void enablePush(menu).then(toast, (e) => toast(errText(e))) },
                      ]
                    : []),
                ],
                [
                  {
                    label: "Remove from this phone",
                    destructive: true,
                    onPress: () => void disablePush(menu).then(() => removeHost(menu.id)).then((h) => hostsChanged(h)),
                  },
                ],
              ]
            : []
        }
      />
      {editing && <EditHost host={editing} onClose={() => setEditing(null)} />}
    </ScrollView>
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
      <Pressable disabled={!ok} onPress={() => void save()} style={[styles.save, !ok && { opacity: 0.4 }]} accessibilityRole="button">
        <Text style={styles.saveText}>Save</Text>
      </Pressable>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, gap: 14 },
  group: { backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center" },
  main: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 16, paddingVertical: 12, minHeight: 60 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  name: { color: C.text, fontSize: 17, fontWeight: "600" },
  addr: { color: C.faint, fontSize: 13, marginTop: 2 },
  more: { paddingHorizontal: 16, paddingVertical: 14 },
  moreText: { color: C.muted, fontSize: 22 },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 16 },
  add: { minHeight: 52, justifyContent: "center", paddingHorizontal: 16 },
  addText: { color: C.accent, fontSize: 17 },
  input: { color: C.text, fontSize: 17, paddingHorizontal: 16, height: 50 },
  hint: { color: C.faint, fontSize: 13, marginVertical: 10, paddingHorizontal: 4 },
  save: { backgroundColor: C.accent, borderRadius: R.pill, alignItems: "center", justifyContent: "center", height: 50, marginBottom: 6 },
  saveText: { color: C.accentInk, fontSize: 17, fontWeight: "700" },
});
