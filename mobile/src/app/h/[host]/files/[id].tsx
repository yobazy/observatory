// A thread's files (S66): its checkout as folders to tap through, and a
// search across every file in it (quick open). A file opens to read.
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View, Platform } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { DirEntry, QuickMatch } from "@shared/nebula/fileText";
import { hitSegments } from "@shared/nebula/fileText";
import { useTreeNames } from "@/nebula/copies";
import { useLive } from "@/nebula/store";
import { fileHref, filesHref, previewHref, useHostId } from "@/nebula/routes";
import { kindOf } from "@/nebula/previewFiles";
import { errText } from "@/nebula/client";
import { listDir, quickOpen } from "@/nebula/changes";
import { Empty } from "@/components/Empty";
import { UNDER_BAR } from "@/components/TabPage";
import { OfflineBar } from "@/components/OfflineBar";
import { Reaching } from "@/components/Reaching";
import { ReadNotice } from "@/components/ReadNotice";
import { haptic } from "@/lib/haptics";
import { C, MONO, R, T, TAP } from "@/theme";
import { Glyph } from "@/components/icons";

const IOS = Platform.OS === "ios";

export default function FilesScreen() {
  const { id, dir = "" } = useLocalSearchParams<{ id: string; dir?: string }>();
  const hostId = useHostId();
  const { world, socket } = useLive(hostId);
  const agent = world.agents[id];
  const wt = agent ? world.worktrees[agent.worktree_id] : undefined;
  const nameOf = useTreeNames();
  const up = socket === "up";
  const insets = useSafeAreaInsets();
  const [entries, setEntries] = useState<DirEntry[] | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<QuickMatch[] | null>(null);
  const [error, setError] = useState("");
  /** Why the last search has no answer. */
  const [missed, setMissed] = useState("");
  const root = wt?.path;

  useEffect(() => {
    if (!root || !up) return;
    listDir(hostId, root, dir).then((e) => (setEntries(e), setError("")), (e) => setError(errText(e)));
  }, [hostId, root, dir, up]);

  useEffect(() => {
    setMissed("");
    if (!root || !query.trim()) return setFound(null);
    let live = true;
    const t = setTimeout(() => quickOpen(hostId, root, query.trim()).then((m) => live && (setFound(m), setMissed("")), (e) => live && (setFound([]), setMissed(errText(e)))), 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [hostId, root, query, up]);

  const rows = useMemo(
    () => (entries ?? []).filter((e) => !e.ignored).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)),
    [entries],
  );

  // iOS's own field, in its header; the web preview has ours below it.
  const search = useMemo(
    () =>
      IOS
        ? ({ placeholder: "Find a file", placement: "stacked", hideWhenScrolling: false, obscureBackground: false, hideNavigationBar: false, autoCapitalize: "none", tintColor: C.accent, textColor: C.text, onChangeText: (e: { nativeEvent: { text: string } }) => setQuery(e.nativeEvent.text), onCancelButtonPress: () => setQuery("") } as const)
        : undefined,
    [],
  );

  if (!wt && !world.loaded)
    return (
      <View style={{ flex: 1 }}>
        <Stack.Screen options={{ title: "Files" }} />
        <Reaching hosts={[hostId]} rows={6} label="Connecting" />
      </View>
    );
  if (!wt || !root) return <Empty title="No checkout" body="This thread's checkout isn't on this machine any more." />;
  const openFile = (rel: string) => {
    haptic.tap();
    // S81: pictures, PDFs and videos open in the previewer.
    const k = kindOf(rel);
    router.push(k === "image" || k === "pdf" || k === "video" ? previewHref(hostId, `${root}/${rel}`, id) : fileHref(hostId, id, rel));
  };

  // Over the list, and on iOS its first row: iOS puts the list under its header, and has to find it first.
  const above = (
    <View style={!IOS && { paddingHorizontal: 16 }}>
      <OfflineBar hosts={[hostId]} />
      <View style={styles.searchWrap}>
        {IOS ? null : (
          <TextInput
            selectionColor={C.accent}
            value={query}
            onChangeText={setQuery}
            placeholder="Find a file"
            placeholderTextColor={C.faint}
            style={styles.search}
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="while-editing"
            accessibilityLabel="Find a file"
          />
        )}
        {dir && !query ? <Text style={styles.path}>{dir}</Text> : null}
      </View>
      {error ? <ReadNotice subject="this folder" error={error} hint={null} /> : null}
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: dir ? dir.split("/").pop()! : nameOf(hostId, wt), headerSearchBarOptions: search, ...(IOS && { headerTransparent: true, headerStyle: { backgroundColor: "transparent" } }) }} />
      {IOS ? null : above}
      {found ? (
        <FlatList
          {...UNDER_BAR}
          ListHeaderComponent={IOS ? above : undefined}
          data={found}
          keyExtractor={(m) => m.path}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 20 }}
          ListEmptyComponent={missed ? <ReadNotice subject="the matches" error={missed} hint={null} /> : <Text style={styles.none}>No file matches.</Text>}
          renderItem={({ item: m, index }) => {
            const name = m.path.split("/").pop()!;
            const off = m.path.length - name.length;
            return (
              <Pressable onPress={() => openFile(m.path)} style={({ pressed }) => [styles.row, index > 0 && styles.line, index === 0 && styles.first, index === found.length - 1 && styles.last, pressed && { backgroundColor: C.press }]}>
                <Text style={styles.name} numberOfLines={1}>
                  {hitSegments(name, m.hits.filter((h) => h >= off).map((h) => h - off)).map((s, i) => (
                    <Text key={i} style={s.hit ? { color: C.accent, fontWeight: "700" } : null}>
                      {s.text}
                    </Text>
                  ))}
                </Text>
                <Text style={styles.dir} numberOfLines={1}>
                  {m.path.slice(0, off) || "."}
                </Text>
              </Pressable>
            );
          }}
        />
      ) : (
        <FlatList
          {...UNDER_BAR}
          ListHeaderComponent={IOS ? above : undefined}
          data={rows}
          keyExtractor={(e) => e.path}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 20 }}
          ListEmptyComponent={entries ? <Text style={styles.none}>An empty folder.</Text> : error ? undefined : <Reaching hosts={[hostId]} rows={6} label="Reading the folder" />}
          renderItem={({ item: e, index }) => (
            <Pressable
              onPress={() => (e.dir ? router.push(filesHref(hostId, id, e.path)) : openFile(e.path))}
              style={({ pressed }) => [styles.row, styles.entry, index > 0 && styles.line, index === 0 && styles.first, index === rows.length - 1 && styles.last, pressed && { backgroundColor: C.press }]}
              accessibilityRole="button"
              accessibilityLabel={e.dir ? `Folder ${e.name}` : e.name}
            >
              <Glyph id={e.dir ? "folder" : "file"} color={e.dir ? C.running : C.faint} size={18} />
              <Text style={[styles.name, { flex: 1 }]} numberOfLines={1}>
                {e.name}
              </Text>
              {e.dir ? <Glyph id="right" color={C.faint} size={13} /> : null}
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  searchWrap: { paddingTop: IOS ? 8 : 16, paddingBottom: 8, gap: 8 },
  search: { backgroundColor: C.raised, color: C.text, borderRadius: R.row, paddingHorizontal: 14, height: TAP, fontSize: T.body },
  path: { color: C.faint, fontFamily: MONO, fontSize: T.caption },
  none: { color: C.faint, fontSize: T.small, padding: 12 },
  row: { backgroundColor: C.panel, paddingHorizontal: 14, paddingVertical: 11, minHeight: 48, justifyContent: "center", borderLeftWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  first: { borderTopLeftRadius: R.card, borderTopRightRadius: R.card, borderTopWidth: StyleSheet.hairlineWidth },
  last: { borderBottomLeftRadius: R.card, borderBottomRightRadius: R.card, borderBottomWidth: StyleSheet.hairlineWidth },
  entry: { flexDirection: "row", alignItems: "center", gap: 10 },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  name: { color: C.text, fontSize: T.label },
  dir: { color: C.faint, fontSize: T.caption, marginTop: 2, fontFamily: MONO },
});
