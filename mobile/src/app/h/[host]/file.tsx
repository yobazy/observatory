// A file from a thread's checkout, to read: numbered, coloured lines that
// scroll sideways; Markdown can be read as Markdown.
import { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, ScrollView, StyleSheet, Text, View } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLive } from "@/nebula/store";
import { useHostId } from "@/nebula/routes";
import { errText } from "@/nebula/client";
import { readFile } from "@/nebula/changes";
import { CodeLine, Widest } from "@/components/CodeLine";
import { Markdown } from "@/components/Markdown";
import { Empty } from "@/components/Empty";
import { Reaching } from "@/components/Reaching";
import { ReadNotice } from "@/components/ReadNotice";
import { Segmented } from "@/components/Segmented";
import { C, MONO, T } from "@/theme";

export default function FileScreen() {
  const { id, path = "" } = useLocalSearchParams<{ id: string; path: string }>();
  const hostId = useHostId();
  const { world, socket } = useLive(hostId);
  const agent = world.agents[id];
  const root = agent ? world.worktrees[agent.worktree_id]?.path : undefined;
  const up = socket === "up";
  const insets = useSafeAreaInsets();
  const [file, setFile] = useState<{ text: string; kind: string } | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"read" | "source">("read");

  const read = useCallback(() => {
    if (!root || !up || !path) return;
    readFile(hostId, root, path).then((f) => (setFile(f), setError("")), (e) => setError(errText(e)));
  }, [hostId, root, path, up]);
  useEffect(read, [read]);

  const lines = useMemo(() => {
    const t = file?.text ?? "";
    return (t.endsWith("\n") ? t.slice(0, -1) : t).split("\n");
  }, [file]);
  const markdown = file?.kind === "markdown";
  const name = path.split("/").pop() ?? path;

  return (
    <View style={{ flex: 1, backgroundColor: C.term }}>
      <Stack.Screen options={{ title: name, headerStyle: { backgroundColor: C.term } }} />
      <Text style={styles.path} numberOfLines={1}>
        {path}
        {file ? `  ·  ${lines.length} lines` : ""}
      </Text>
      {markdown && (
        <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
          <Segmented<"read" | "source"> value={mode} onChange={setMode} options={[{ id: "read", label: "Read" }, { id: "source", label: "Source" }]} />
        </View>
      )}
      {error && !file ? <View style={{ paddingHorizontal: 16 }}><ReadNotice subject="this file" error={error} hint={null} onAgain={read} /></View> : !file ? up && world.loaded && !root ? <Empty title="Not here any more" body="The thread this file belongs to is gone from that machine." /> : <Reaching hosts={[hostId]} rows={8} label="Reading the file" /> : null}
      {file && markdown && mode === "read" ? (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24 }}>
          <Markdown text={file.text} />
        </ScrollView>
      ) : file ? (
        <ScrollView horizontal style={{ flex: 1 }} contentContainerStyle={{ minWidth: "100%" }} showsHorizontalScrollIndicator={false}>
          <View style={{ flexGrow: 1 }}>
          <Widest lines={lines} path={path} />
          <FlatList
            data={lines}
            keyExtractor={(_, i) => String(i)}
            initialNumToRender={60}
            windowSize={12}
            contentContainerStyle={{ paddingVertical: 8, paddingBottom: insets.bottom + 24 }}
            renderItem={({ item, index }) => <CodeLine n={index + 1} text={item} path={path} width={String(lines.length).length} />}
          />
          </View>
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  path: { color: C.faint, fontFamily: MONO, fontSize: T.caption, paddingHorizontal: 16, paddingVertical: 8 },
});
