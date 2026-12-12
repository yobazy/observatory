// New task: pick a project (and a checkout, the main one unless you choose
// another), say what to do, Start. It opens the new thread.
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AgentKind } from "@shared/nebula/types";
import { useApp, getApp } from "@/nebula/store";
import { errText, invoke, request } from "@/nebula/client";
import { checkouts, createAgentBody, defaultKind } from "@/nebula/newTask";
import { haptic } from "@/lib/haptics";
import { C, R } from "@/theme";

const KIND_LABEL: Record<AgentKind, string> = {
  claude: "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  pi: "Pi",
  muse: "Muse",
  grok: "Grok",
  open_code: "OpenCode",
  custom: "Custom",
};

export default function NewTask() {
  const params = useLocalSearchParams<{ project?: string }>();
  const world = useApp((s) => s.world);
  const insets = useSafeAreaInsets();
  const projects = useMemo(() => Object.values(world.projects).sort((a, b) => a.sort_order - b.sort_order), [world.projects]);
  const [project, setProject] = useState(params.project ?? projects[0]?.id ?? "");
  const trees = useMemo(() => checkouts(Object.values(world.worktrees), project), [world.worktrees, project]);
  const [worktree, setWorktree] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void invoke<Record<string, unknown>>("read_settings").then(setSettings, () => {});
  }, []);
  useEffect(() => {
    if (!project && projects[0]) setProject(projects[0].id);
  }, [project, projects]);
  const where = trees.find((t) => t.id === worktree) ?? trees[0];
  const kind = defaultKind(settings);
  const ready = !!where && !!prompt.trim() && !busy;

  const start = async () => {
    if (!ready || !where) return;
    setBusy(true);
    setError("");
    haptic.press();
    try {
      const taken = Object.values(getApp().world.agents)
        .filter((a) => a.worktree_id === where.id)
        .map((a) => a.name);
      const created = await request("CreateAgent", createAgentBody({ worktree: where.id, kind, settings, prompt, taken }));
      haptic.ok();
      if (created && "Agent" in created) router.replace(`/thread/${created.Agent}`);
      else router.back();
    } catch (e) {
      haptic.warn();
      setError(errText(e));
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={[styles.wrap, { paddingBottom: insets.bottom + 20 }]} keyboardShouldPersistTaps="handled">
      <Text style={styles.label}>Project</Text>
      <View style={styles.chips}>
        {projects.map((p) => (
          <Chip
            key={p.id}
            on={p.id === project}
            label={p.name}
            onPress={() => {
              setProject(p.id);
              setWorktree(null);
            }}
          />
        ))}
        {!projects.length && (
          <>
            <Text style={styles.muted}>No projects on this machine yet.</Text>
            <Chip on label="Add a project" onPress={() => router.replace("/add")} />
          </>
        )}
      </View>
      {trees.length > 1 && (
        <>
          <Text style={styles.label}>Checkout</Text>
          <View style={styles.chips}>
            {trees.map((t) => (
              <Chip key={t.id} on={t.id === where?.id} label={t.is_main ? `${t.branch} (main)` : t.branch} onPress={() => setWorktree(t.id)} />
            ))}
          </View>
        </>
      )}
      <Text style={styles.label}>Task</Text>
      <TextInput
        value={prompt}
        onChangeText={setPrompt}
        placeholder="What should it do?"
        placeholderTextColor={C.faint}
        multiline
        autoFocus
        style={styles.prompt}
        accessibilityLabel="Task"
      />
      <Text style={styles.muted}>Runs {KIND_LABEL[kind]}, as New task on the Mac does.</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable disabled={!ready} onPress={() => void start()} style={[styles.go, !ready && { opacity: 0.4 }]} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.accentInk} /> : <Text style={styles.goText}>Start</Text>}
      </Pressable>
    </ScrollView>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress(): void }) {
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={[styles.chip, on && styles.chipOn]}
    >
      <Text style={[styles.chipText, on && { color: C.accentInk }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 20, gap: 10, backgroundColor: C.night, flexGrow: 1 },
  label: { color: C.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6, marginTop: 6 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderRadius: R.pill, backgroundColor: C.raised, paddingHorizontal: 14, paddingVertical: 8, maxWidth: "100%" },
  chipOn: { backgroundColor: C.accent },
  chipText: { color: C.text, fontSize: 15 },
  prompt: {
    color: C.text,
    fontSize: 16,
    lineHeight: 22,
    backgroundColor: C.panel,
    borderRadius: R.card,
    padding: 14,
    minHeight: 120,
    textAlignVertical: "top",
  },
  muted: { color: C.faint, fontSize: 13 },
  error: { color: C.error, fontSize: 15 },
  go: { backgroundColor: C.accent, borderRadius: R.pill, alignItems: "center", justifyContent: "center", height: 50, marginTop: 8 },
  goText: { color: C.accentInk, fontSize: 17, fontWeight: "700" },
});
