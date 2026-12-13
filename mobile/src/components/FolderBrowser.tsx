// A machine's folders, one level at a time, as Orca's host folder browser:
// Home and ~/Programming to jump to, the folder you're in (marked when it's a
// git checkout), Up, and its folders to tap into (checkouts marked). The
// button under it is the caller's: "Add this folder", "Clone here".
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { conn, errText } from "@/nebula/client";
import { shortcuts, type Listing } from "@/nebula/addProject";
import { haptic } from "@/lib/haptics";
import { C, MONO, R } from "@/theme";

export function FolderBrowser({ hostId, home, start, onListing }: { hostId: string; home: Listing; start: string; onListing(l: Listing): void }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const go = useCallback(
    async (path: string) => {
      setBusy(true);
      setError("");
      try {
        const l = await conn(hostId).invoke<Listing>("list_folders", { path });
        setListing(l);
        onListing(l);
      } catch (e) {
        setError(errText(e));
      } finally {
        setBusy(false);
      }
    },
    [hostId, onListing],
  );

  useEffect(() => {
    void go(start);
    // Only where it starts; after that the taps move it.
  }, [start]);

  const tap = (path: string) => {
    haptic.tap();
    void go(path);
  };
  const marks = new Set(listing?.checkouts ?? []);
  const tilde = (p: string) => (p === home.path || p.startsWith(`${home.path}/`) ? `~${p.slice(home.path.length)}` : p);

  return (
    <View style={{ gap: 10 }}>
      <View style={styles.shortcuts}>
        {shortcuts(home).map((s) => (
          <Pressable key={s.path} onPress={() => tap(s.path)} hitSlop={{ top: 7, bottom: 7 }} style={[styles.short, listing?.path === s.path && styles.shortOn]} accessibilityRole="button">
            <Text style={[styles.shortText, listing?.path === s.path && { color: C.accentInk }]}>{s.label}</Text>
          </Pressable>
        ))}
        {busy && <ActivityIndicator color={C.muted} />}
      </View>
      {listing && (
        <View style={styles.here}>
          <Text style={styles.path} numberOfLines={2}>
            {tilde(listing.path)}
          </Text>
          {listing.repo && <Text style={styles.git}>git checkout</Text>}
        </View>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {listing && (
        <View style={styles.group}>
          {listing.parent && (
            <Row label="Up" detail={tilde(listing.parent)} onPress={() => tap(listing.parent!)} first />
          )}
          {listing.folders.map((f, i) => (
            <Row key={f} label={f} git={marks.has(f)} onPress={() => tap(`${listing.path.replace(/\/+$/, "")}/${f}`)} first={!listing.parent && i === 0} />
          ))}
          {!listing.folders.length && <Text style={styles.none}>No folders in here.</Text>}
        </View>
      )}
    </View>
  );
}

function Row({ label, detail, git, first, onPress }: { label: string; detail?: string; git?: boolean; first?: boolean; onPress(): void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={git ? `${label}, git checkout` : label} style={({ pressed }) => [styles.row, !first && styles.rowLine, pressed && { backgroundColor: C.press }]}>
      <Text style={styles.icon}>{detail ? "↑" : "▸"}</Text>
      <Text style={styles.name} numberOfLines={1}>
        {label}
      </Text>
      {git && <Text style={styles.git}>git</Text>}
      {detail ? (
        <Text style={styles.detail} numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  shortcuts: { flexDirection: "row", gap: 8, alignItems: "center" },
  short: { borderRadius: R.pill, backgroundColor: C.raised, paddingHorizontal: 14, paddingVertical: 7 },
  shortOn: { backgroundColor: C.accent },
  shortText: { color: C.text, fontSize: 14 },
  here: { flexDirection: "row", alignItems: "center", gap: 8 },
  path: { color: C.muted, fontFamily: MONO, fontSize: 13, flex: 1 },
  git: { flexShrink: 0, color: C.done, fontSize: 12, fontWeight: "700", borderWidth: 1, borderColor: C.done, borderRadius: 6, paddingHorizontal: 5, overflow: "hidden" },
  group: { backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, minHeight: 46 },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  icon: { color: C.faint, fontSize: 14, width: 14 },
  name: { color: C.text, fontSize: 16, flexShrink: 1 },
  detail: { color: C.faint, fontSize: 13, flex: 1, textAlign: "right" },
  none: { color: C.faint, fontSize: 14, padding: 14 },
  error: { color: C.error, fontSize: 14 },
});
