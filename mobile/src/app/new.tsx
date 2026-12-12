// New task (S70), as Orca's new workspace: the project (one entry however
// many machines have it), where it runs, a new worktree or a checkout it
// has, which agent or a plain terminal, and the task. Everything but the
// task has a default, so Project · Task · Start is enough; each row opens
// its choices under it. Where it runs defaults to the machine it was opened
// from, else the last used, else the first reached. Start waits for that
// machine, makes the worktree, then starts the agent or the terminal and
// opens it (startTask.ts).
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AgentKind } from "@shared/nebula/types";
import { KIND_LABEL } from "@shared/nebula/harnesses";
import { getApp, liveOf, useApp } from "@/nebula/store";
import { conn, errText, whenReady } from "@/nebula/client";
import { usedHost } from "@/nebula/boot";
import { defaultHost, useMachines, useProjectGroups } from "@/nebula/fleet";
import { terminalHref, threadHref } from "@/nebula/routes";
import type { Location, ProjectGroup } from "@/nebula/projectGroups";
import { baseFor, checkouts, freeBranch, kindsOffered, wantedBranch } from "@/nebula/newTask";
import { startTask, StartError } from "@/nebula/startTask";
import { newWorktree } from "@/nebula/worktrees";
import { Option, PickGroup, PickRow } from "@/components/PickRow";
import { ProjectMark } from "@/components/ProjectMark";
import { Mic, useDictation } from "@/components/Mic";
import { withHeard } from "@/lib/dictation";
import { haptic } from "@/lib/haptics";
import { markStarted } from "@/lib/joy";
import { C, MONO, R } from "@/theme";

type Settings = Record<string, unknown>;
type Run = AgentKind | "terminal";
type Row = "project" | "runOn" | "where" | "base" | "agent";
const NEW = "new";

/** Where a group runs unless you pick: on the default machine when it's
 *  there and reached, else the first reached, else its first. */
const defaultAt = (g: ProjectGroup, prefer: string | null): Location =>
  g.locations.find((l) => l.online && l.hostId === prefer) ?? g.locations.find((l) => l.online) ?? g.locations[0];
const sameAt = (l: Location, sel: { hostId: string; projectId: string } | null) => !!sel && l.hostId === sel.hostId && l.projectId === sel.projectId;

export default function NewTask() {
  const params = useLocalSearchParams<{ project?: string; host?: string }>();
  const insets = useSafeAreaInsets();
  const groups = useProjectGroups();
  const machines = useMachines();
  const hosts = useApp((s) => s.hosts);
  const [prefer] = useState(() => defaultHost(getApp(), params.host));

  const [sel, setSel] = useState<{ hostId: string; projectId: string } | null>(
    params.project && params.host ? { hostId: params.host, projectId: params.project } : null,
  );
  // Held while Start runs: switching machines empties the list a moment.
  const [pinned, setPinned] = useState<{ group: ProjectGroup; at: Location } | null>(null);
  const found = groups.find((g) => g.locations.some((l) => sameAt(l, sel))) ?? groups[0];
  const group = pinned?.group ?? found;
  const at = pinned?.at ?? (group ? (group.locations.find((l) => sameAt(l, sel)) ?? defaultAt(group, prefer)) : null);
  const dictation = useDictation(at?.hostId);
  const world = machines.find((m) => m.hostId === at?.hostId)?.world;
  const allTrees = useMemo(() => Object.values(world?.worktrees ?? {}), [world]);
  const trees = useMemo(() => (at ? checkouts(allTrees, at.projectId) : []), [allTrees, at]);

  const [settingsBy, setSettingsBy] = useState<Record<string, Settings>>({});
  const [localBy, setLocalBy] = useState<Record<string, string[]>>({});
  const [where, setWhere] = useState<string>(NEW);
  const [typed, setTyped] = useState("");
  const [base, setBase] = useState<string | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [task, setTask] = useState("");
  const [open, setOpen] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const atKey = at ? `${at.hostId}\n${at.projectId}` : "";
  // Each machine's Settings › Agents, and the project's branches there.
  useEffect(() => {
    if (!at?.online || settingsBy[at.hostId]) return;
    const id = at.hostId;
    void conn(id)
      .invoke<Settings>("read_settings").then((s) => setSettingsBy((m) => ({ ...m, [id]: s ?? {} })), () => {});
  }, [at?.hostId, at?.online, settingsBy]);
  useEffect(() => {
    if (!at?.online) return;
    const key = atKey;
    void conn(at.hostId)
      .invoke<string[]>("local_branches", { repo: at.path }).then((b) => setLocalBy((m) => ({ ...m, [key]: b ?? [] })), () => {});
  }, [atKey, at?.online]);
  // Another project or machine: its own checkouts and base.
  useEffect(() => {
    setWhere(NEW);
    setBase(null);
  }, [atKey]);

  const settings = (at && settingsBy[at.hostId]) ?? {};
  const kinds = kindsOffered(settings);
  const chosen: Run = run ?? kinds[0];
  const local = localBy[atKey] ?? [];
  const checkout = where === NEW ? null : (trees.find((t) => t.id === where) ?? null);
  const isNew = !checkout;
  const branch = at ? freeBranch(wantedBranch(task, typed), allTrees, at.projectId, local) : "";
  const defaultBase = baseFor(settings, null) ?? trees.find((t) => t.is_main)?.branch ?? "the default branch";
  const ready = !!at && at.online && !busy && (!isNew || !!branch);
  const toggle = (r: Row) => setOpen((o) => (o === r || (r === "where" && o === "base") ? null : r));
  const others = group ? hosts.filter((h) => !group.locations.some((l) => l.hostId === h.id)) : [];

  const setUpOn = (hostId: string) => {
    if (!group?.source) return;
    router.replace({ pathname: "/add", params: { clone: group.source, host: hostId } });
  };

  const start = async () => {
    if (!ready || !at || !group) return;
    setSel({ hostId: at.hostId, projectId: at.projectId });
    setPinned({ group, at });
    setBusy(true);
    setError("");
    setOpen(null);
    haptic.press();
    try {
      const started = await startTask(
        {
          hostId: at.hostId,
          hostName: at.hostName,
          project: at.projectId,
          where: checkout ? { worktree: checkout.id } : { branch, base: baseFor(settings, base) },
          run: chosen === "terminal" ? "terminal" : { kind: chosen },
          prompt: task,
          settings,
        },
        {
          whenReady: (id) => whenReady(id),
          newWorktree: (project, branch, base) => newWorktree(at.hostId, project, branch, base),
          request: (variant, body) => conn(at.hostId).request(variant, body),
          namesIn: (w) =>
            Object.values(liveOf(getApp(), at.hostId).world.agents)
              .filter((a) => a.worktree_id === w)
              .map((a) => a.name),
        },
      );
      haptic.ok();
      usedHost(at.hostId);
      if ("thread" in started) {
        markStarted(`${at.hostId}/${started.thread}`); // S82: it lands with a pulse
        router.replace(threadHref(at.hostId, started.thread));
      }
      else router.replace(terminalHref(at.hostId, started.terminal, "terminal"));
    } catch (e) {
      haptic.warn();
      // The worktree it made stays: the retry starts in it.
      if (e instanceof StartError && e.worktree) setWhere(e.worktree);
      setError(errText(e));
      setPinned(null);
      setBusy(false);
    }
  };

  const startButton = (
    <Pressable disabled={!ready} onPress={() => void start()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Start">
      <Text style={[styles.headStart, !ready && { opacity: 0.4 }]}>Start</Text>
    </Pressable>
  );

  if (!group || !at) {
    const reached = machines.some((m) => m.online);
    return (
      <View style={[styles.wrap, styles.empty]}>
        {reached ? (
          <>
            <Text style={styles.emptyTitle}>No projects yet</Text>
            <Text style={[styles.muted, { textAlign: "center" }]}>Add one on any of your machines, then start a task in it.</Text>
            <Pressable onPress={() => router.replace("/add")} style={styles.go} accessibilityRole="button">
              <Text style={styles.goText}>Add a project</Text>
            </Pressable>
          </>
        ) : (
          <>
            <ActivityIndicator color={C.muted} />
            <Text style={styles.muted}>Reaching your machines…</Text>
          </>
        )}
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={[styles.wrap, { paddingBottom: insets.bottom + 20 }]} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ headerRight: () => startButton }} />
      <PickGroup>
        <PickRow
          first
          label="Project"
          value={group.name}
          icon={<ProjectMark name={group.name} places={group.locations.map((l) => ({ hostId: l.hostId, path: l.path }))} size={22} />}
          open={open === "project"} onPress={groups.length > 1 ? () => toggle("project") : undefined}>
          {groups.map((g) => (
            <Option
              key={g.key}
              label={g.name}
              icon={<ProjectMark name={g.name} places={g.locations.map((l) => ({ hostId: l.hostId, path: l.path }))} size={24} />}
              detail={g.locations.map((l) => l.hostName).join(" · ")}
              on={g.key === group.key}
              onPress={() => {
                const to = defaultAt(g, prefer);
                setSel({ hostId: to.hostId, projectId: to.projectId });
                setOpen(null);
              }}
            />
          ))}
        </PickRow>
        <PickRow
          label="Run on"
          value={at.online ? at.hostName : `${at.hostName} (not reached)`}
          open={open === "runOn"}
          onPress={group.locations.length > 1 || (others.length && group.source) ? () => toggle("runOn") : undefined}
        >
          {group.locations.map((l) => (
            <Option
              key={`${l.hostId}-${l.projectId}`}
              label={l.hostName}
              detail={!l.online ? "Not reached now" : l.path}
              on={sameAt(l, { hostId: at.hostId, projectId: at.projectId })}
              disabled={!l.online}
              onPress={() => {
                setSel({ hostId: l.hostId, projectId: l.projectId });
                setOpen(null);
              }}
            />
          ))}
          {group.source
            ? others.map((h) => (
                <Option key={h.id} accent label={`Set up on ${h.name}`} detail={`Clone ${group.source}`} onPress={() => setUpOn(h.id)} />
              ))
            : null}
        </PickRow>
        <PickRow
          label="Where"
          value={checkout ? (checkout.is_main ? `${checkout.branch} (main)` : checkout.branch) : `New worktree · ${branch}`}
          open={open === "where" || open === "base"}
          onPress={() => toggle("where")}
        >
          <Option label="New worktree" detail={`${branch} from ${base ?? defaultBase}`} on={isNew} onPress={() => setWhere(NEW)} />
          {isNew ? (
            <View style={styles.fields}>
              <Text style={styles.fieldLabel}>Branch</Text>
              <TextInput
                value={typed}
                onChangeText={setTyped}
                placeholder={`Automatic: ${branch}`}
                placeholderTextColor={C.faint}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.field}
                accessibilityLabel="Branch"
              />
              <Pressable onPress={() => setOpen((o) => (o === "base" ? "where" : "base"))} style={styles.baseRow} accessibilityRole="button" accessibilityLabel={`From, ${base ?? defaultBase}`}>
                <Text style={styles.fieldLabel}>From</Text>
                <Text style={styles.baseValue} numberOfLines={1}>
                  {base ?? defaultBase}
                </Text>
                <Text style={styles.chev}>{open === "base" ? "⌃" : "›"}</Text>
              </Pressable>
              {open === "base" ? (
                <View>
                  <Option label={defaultBase} detail="The default" on={!base} onPress={() => (setBase(null), setOpen("where"))} />
                  {local
                    .filter((b) => b !== defaultBase)
                    .map((b) => (
                      <Option key={b} label={b} on={base === b} onPress={() => (setBase(b), setOpen("where"))} />
                    ))}
                </View>
              ) : null}
            </View>
          ) : null}
          {trees.map((t) => (
            <Option key={t.id} label={t.is_main ? `${t.branch} (main)` : t.branch} detail="Existing checkout" on={t.id === checkout?.id} onPress={() => (setWhere(t.id), setOpen(null))} />
          ))}
        </PickRow>
        <PickRow label="Agent" value={chosen === "terminal" ? "Terminal only" : KIND_LABEL[chosen]} open={open === "agent"} onPress={() => toggle("agent")}>
          {kinds.map((k, i) => (
            <Option key={k} label={KIND_LABEL[k]} detail={i === 0 ? "Your default" : undefined} on={chosen === k} onPress={() => (setRun(k), setOpen(null))} />
          ))}
          <Option label="Terminal only" detail="A shell in the checkout, no agent" on={chosen === "terminal"} onPress={() => (setRun("terminal"), setOpen(null))} />
        </PickRow>
      </PickGroup>

      {chosen === "terminal" ? (
        <Text style={styles.muted}>Opens a shell in {checkout ? checkout.branch : `the new worktree ${branch}`} on {at.hostName}.</Text>
      ) : (
        <View>
          <TextInput
            value={task}
            onChangeText={setTask}
            placeholder="What should it do? Leave it empty to start it idle."
            placeholderTextColor={C.faint}
            multiline
            autoFocus
            style={styles.prompt}
            accessibilityLabel="Task"
          />
          {dictation && (
            <View style={styles.mic}>
              <Mic hostId={at.hostId} size={36} onText={(heard) => setTask((t) => withHeard(t, heard))} />
            </View>
          )}
        </View>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable disabled={!ready} onPress={() => void start()} style={[styles.go, !ready && { opacity: 0.4 }]} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.accentInk} /> : <Text style={styles.goText}>{hosts.length > 1 ? `Start on ${at.hostName}` : "Start"}</Text>}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, gap: 12, backgroundColor: C.night, flexGrow: 1 },
  empty: { justifyContent: "center", alignItems: "center", gap: 14, padding: 28 },
  emptyTitle: { color: C.text, fontSize: 20, fontWeight: "600" },
  fields: { paddingLeft: 36, paddingRight: 14, paddingVertical: 6, gap: 6 },
  fieldLabel: { color: C.muted, fontSize: 13, fontWeight: "600" },
  field: { color: C.text, fontSize: 16, fontFamily: MONO, backgroundColor: C.panel, borderRadius: R.row, paddingHorizontal: 12, paddingVertical: 10 },
  baseRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40 },
  baseValue: { flex: 1, color: C.text, fontSize: 15, fontFamily: MONO, textAlign: "right" },
  chev: { color: C.faint, fontSize: 18, width: 14, textAlign: "center" },
  prompt: {
    color: C.text,
    fontSize: 16,
    lineHeight: 22,
    backgroundColor: C.panel,
    borderRadius: R.card,
    padding: 14,
    paddingBottom: 48,
    minHeight: 120,
    textAlignVertical: "top",
  },
  mic: { position: "absolute", right: 8, bottom: 8 },
  headStart: { color: C.accent, fontSize: 17, fontWeight: "600", paddingHorizontal: 6 },
  muted: { color: C.faint, fontSize: 14, lineHeight: 20 },
  error: { color: C.error, fontSize: 15, lineHeight: 21 },
  go: { backgroundColor: C.accent, borderRadius: R.pill, alignItems: "center", justifyContent: "center", height: 50, paddingHorizontal: 24, alignSelf: "stretch" },
  goText: { color: C.accentInk, fontSize: 17, fontWeight: "700" },
});
