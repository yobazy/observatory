// A thread's files (S66): its checkout as folders to tap through, and a
// search across every file in it (quick open). A file opens to read.
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { DirEntry, QuickMatch } from "@shared/nebula/fileText";
import { hitSegments } from "@shared/nebula/fileText";
import { useLive } from "@/nebula/store";
import { fileHref, filesHref, previewHref, useHostId } from "@/nebula/routes";
import { kindOf } from "@/nebula/previewFiles";
import { errText } from "@/nebula/client";
import { listDir, quickOpen } from "@/nebula/changes";
import { Empty } from "@/components/Empty";
import { haptic } from "@/lib/haptics";
import { C, MONO, T } from "@/theme";

export default function FilesScreen() {
  const { id, dir = "" } = useLocalSearchParams<{ id: string; dir?: string }>();
  const hostId = useHostId();
  const { world, socket } = useLive(hostId);
  const agent = world.agents[id];
  const wt = agent ? world.worktrees[agent.worktree_id] : undefined;
  const up = socket === "up";
  const insets = useSafeAreaInsets();
  const [entries, setEntries] = useState<DirEntry[] | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<QuickMatch[] | null>(null);
  const [error, setError] = useState("");
  const root = wt?.path;

  useEffect(() => {
    if (!root || !up) return;
    listDir(hostId, root, dir).then(setEntries, (e) => setError(errText(e)));
  }, [hostId, root, dir, up]);

  useEffect(() => {
    if (!root || !query.trim()) return setFound(null);
    let live = true;
    const t = setTimeout(() => quickOpen(hostId, root, query.trim()).then((m) => live && setFound(m), () => {}), 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [hostId, root, query]);

  const rows = useMemo(
    () => (entries ?? []).filter((e) => !e.ignored).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)),
    [entries],
  );

  if (!wt || !root) return <Empty title="No checkout" body="This thread's checkout isn't on this machine any more." />;
  const openFile = (rel: string) => {
    haptic.tap();
    // S81: pictures, PDFs and videos open in the previewer.
    const k = kindOf(rel);
    router.push(k === "image" || k === "pdf" || k === "video" ? previewHref(hostId, `${root}/${rel}`, id) : fileHref(hostId, id, rel));
  };

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: dir ? dir.split("/").pop()! : wt.branch }} />
      <View style={styles.searchWrap}>
        <TextInput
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
        {dir && !query ? <Text style={styles.path}>{dir}</Text> : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {found ? (
        <FlatList
          data={found}
          keyExtractor={(m) => m.path}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 20 }}
          ListEmptyComponent={<Text style={styles.none}>No file matches.</Text>}
          renderItem={({ item: m, index }) => {
            const name = m.path.split("/").pop()!;
            const off = m.path.length - name.length;
            return (
              <Pressable onPress={() => openFile(m.path)} style={({ pressed }) => [styles.row, index > 0 && styles.line, pressed && { backgroundColor: C.press }]}>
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
          data={rows}
          keyExtractor={(e) => e.path}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 20 }}
          ListEmptyComponent={<Text style={styles.none}>{entries ? "An empty folder." : "Reading…"}</Text>}
          renderItem={({ item: e, index }) => (
            <Pressable
              onPress={() => (e.dir ? router.push(filesHref(hostId, id, e.path)) : openFile(e.path))}
              style={({ pressed }) => [styles.row, styles.entry, index > 0 && styles.line, pressed && { backgroundColor: C.press }]}
              accessibilityRole="button"
              accessibilityLabel={e.dir ? `Folder ${e.name}` : e.name}
            >
              <Text style={[styles.icon, e.dir && { color: C.running }]}>{e.dir ? "▸" : "·"}</Text>
              <Text style={[styles.name, { flex: 1 }]} numberOfLines={1}>
                {e.name}
              </Text>
              {e.dir && <Text style={styles.chev}>›</Text>}
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  searchWrap: { padding: 16, paddingBottom: 8, gap: 8 },
  search: { backgroundColor: C.raised, color: C.text, borderRadius: 10, paddingHorizontal: 12, height: 38, fontSize: 16 },
  path: { color: C.faint, fontFamily: MONO, fontSize: 12 },
  error: { color: C.error, fontSize: 14, paddingHorizontal: 16 },
  none: { color: C.faint, fontSize: 14, padding: 12 },
  row: { backgroundColor: C.panel, paddingHorizontal: 14, paddingVertical: 11, minHeight: 48, justifyContent: "center", borderRadius: 0 },
  entry: { flexDirection: "row", alignItems: "center", gap: 10 },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  icon: { color: C.faint, fontSize: 14, width: 12, textAlign: "center" },
  name: { color: C.text, fontSize: 15 },
  dir: { color: C.faint, fontSize: 12, marginTop: 2, fontFamily: MONO },
  chev: { color: C.faint, fontSize: T.chevron },
});
