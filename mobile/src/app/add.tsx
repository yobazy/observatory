// Add project (S68), as Orca's mobile Add project on Observatory's own
// commands: which machine (the one it was opened for, else the last used,
// else the first reached), then Open folder (browse its folders, add one), Clone from URL
// (cloneRun.ts: into a folder, with git's progress and Cancel, then add it) or New project (a name and a
// folder, created with git init). A folder outside git asks before git init,
// as the desktop does; one already a project opens it. After any of them the
// project is marked on Projects. Projects' "Add to another machine…" opens
// it with `host` and `clone` set: Clone from URL, its origin filled in.
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getApp, liveOf, setApp, useApp, useLive } from "@/nebula/store";
import { usedHost } from "@/nebula/boot";
import { conn, errText } from "@/nebula/client";
import { defaultHost } from "@/nebula/fleet";
import { baseName, defaultParent, joinPath, nameProblem, planAdd, projectAt, type FolderInfo, type Listing } from "@/nebula/addProject";
import { runClone, type Progress } from "@/nebula/cloneRun";
import { folderName } from "@shared/nebula/folderBrowse";
import { MachinePick } from "@/components/MachinePick";
import { FolderBrowser } from "@/components/FolderBrowser";
import { Segmented } from "@/components/Segmented";
import { Sheet } from "@/components/Sheet";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { C, MONO, R } from "@/theme";

type Mode = "folder" | "clone" | "new";
type Ask = { kind: "init" | "create"; path: string };

const ASK = {
  init: { title: "Not a git repository", body: (p: string) => `${p} isn't a git repository, and nebula projects are. Run git init in it?`, confirm: "Run git init" },
  create: { title: "Create folder", body: (p: string) => `${p} doesn't exist. Create it and make it a git repository?`, confirm: "Create project" },
};

export default function AddProject() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ clone?: string; host?: string }>();
  const cloneFrom = params.clone;
  const [hostId, setHostId] = useState(() => defaultHost(getApp(), params.host));
  const host = useApp((s) => s.hosts.find((h) => h.id === hostId) ?? null);
  const live = useLive(hostId);
  const up = live.socket === "up";
  const daemon = live.world.loaded && live.world.link.state === "connected";
  const c = conn(hostId ?? "");
  const [mode, setMode] = useState<Mode>(cloneFrom ? "clone" : "folder");
  const [home, setHome] = useState<Listing | null>(null);
  const [homeError, setHomeError] = useState("");
  const [tries, setTries] = useState(0);
  const [here, setHere] = useState<Listing | null>(null);
  const [parent, setParent] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [url, setUrl] = useState(cloneFrom ?? "");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [ask, setAsk] = useState<Ask | null>(null);
  /** The clone under way, once the machine says how far it is. */
  const [cloning, setCloning] = useState<(Progress & { cancel(): void }) | null>(null);

  // The machine's home folder, once it's reached: where browsing starts and
  // what the default folder for a clone or a new project is read from.
  useEffect(() => {
    if (!up) return;
    let live = true;
    setHomeError("");
    c.invoke<Listing>("list_folders", { path: null }).then(
      (l) => {
        if (!live) return;
        setHome(l);
        setParent((p) => p ?? defaultParent(l, liveOf(getApp(), hostId).prefs.projectsFolder));
      },
      (e) => live && setHomeError(errText(e)),
    );
    return () => {
      live = false;
    };
  }, [hostId, up, tries]);

  const onListing = useCallback((l: Listing | null) => setHere(l), []);
  // Another browser, another folder: none until it lists.
  useEffect(() => setHere(null), [hostId, mode, picking]);
  const projectsFolder = live.prefs.projectsFolder;
  const tilde = (p: string) => (home && (p === home.path || p.startsWith(`${home.path}/`)) ? `~${p.slice(home.path.length)}` : p);

  const focused = useIsFocused();
  const front = useRef(true);
  front.current = focused;
  useEffect(
    () => () => {
      front.current = false;
    },
    [],
  );

  const done = (id: string, message: string) => {
    haptic.ok();
    if (hostId) {
      usedHost(hostId);
      setApp({ focus: { hostId, projectId: id, note: "Added" } });
    }
    // You may have gone elsewhere while it cloned: say so, and leave you there.
    if (!front.current) return toast(message, 6_000, true, { label: "Open", run: () => router.navigate("/projects") });
    toast(message);
    router.dismissTo("/projects");
  };

  const register = async (path: string, createMissing: boolean) => {
    const created = await c.request("AddProject", { path, name: null, create_missing: createMissing });
    if (created && "Project" in created) done(created.Project, `Added ${baseName(path)} on ${host?.name ?? "the machine"}`);
    else if (front.current) router.dismissTo("/projects");
  };

  /** Run `step`, showing `label` meanwhile and its failure under the form. */
  const run = async (label: string, step: () => Promise<void>) => {
    setBusy(label);
    setError("");
    haptic.press();
    try {
      await step();
    } catch (e) {
      haptic.warn();
      setError(errText(e));
      if (!front.current) toast(errText(e), 6_000);
    } finally {
      setBusy("");
    }
  };

  const addFolder = async (path: string) => {
    const info = await c.invoke<FolderInfo>("inspect_folder", { path });
    const plan = planAdd(liveOf(getApp(), hostId).world, info);
    if (plan.kind === "known") done(plan.project.id, `${plan.project.name} is already a project, so it's open now`);
    else if (plan.kind === "add") await register(info.path, false);
    else setAsk({ kind: plan.kind, path: info.path });
  };

  const clone = async () => {
    const job = runClone((cmd, args) => c.invoke(cmd, args), url, parent!, (p) => setCloning({ ...p, cancel: job.cancel }));
    const path = await job.path.finally(() => setCloning(null));
    if (!path) return;
    setBusy("Adding…");
    try {
      await addFolder(path);
    } catch (e) {
      throw new Error(`Cloned into ${tilde(path)}, but couldn't add it: ${errText(e)}`);
    }
  };

  const create = async () => {
    const path = joinPath(parent!, name);
    const info = await c.invoke<FolderInfo>("inspect_folder", { path });
    if (info.exists) throw new Error(`${tilde(info.path)} already exists. Use Open folder to add it.`);
    await register(path, true);
  };

  const problem = mode === "new" && name ? nameProblem(name) : null;
  const can = !busy && up && daemon && (mode === "folder" ? !!here : !!parent && (mode === "clone" ? !!url.trim() : !!name.trim() && !problem));
  const go = () => {
    if (!can) return;
    if (mode === "folder") void run("Adding…", () => addFolder(here!.path));
    else if (mode === "clone") void run("Cloning…", clone);
    else void run("Creating…", create);
  };
  // The button names the folder it takes.
  const hereName = here && home ? folderName(here.path, home.path).replace(/^~$/, "home") : null;
  const known = here ? projectAt(live.world, here.path) : undefined;
  const label = picking
    ? hereName ? `Use ${hereName}` : "Use this folder"
    : mode === "folder"
      ? known ? `Open ${known.name}` : hereName ? `Add ${hereName}` : "Add this folder"
      : mode === "clone" ? "Clone and add" : "Create project";
  // Open folder leads only on a checkout or a project, as the desktop's does;
  // anywhere else adding means git init, so the button is quieter.
  const quiet = mode === "folder" && !picking && !!here && !here.repo && !known;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
        <Text style={styles.label}>Machine</Text>
        <MachinePick
          value={hostId}
          onPick={(h) => {
            if (busy) return;
            setHome(null);
            setHomeError("");
            setHere(null);
            setParent(null);
            setPicking(false);
            setError("");
            setHostId(h.id);
          }}
        />
        <Segmented
          value={mode}
          onChange={(m) => {
            setMode(m);
            setPicking(false);
            setError("");
          }}
          options={[
            { id: "folder", label: "Open folder" },
            { id: "clone", label: "Clone from URL" },
            { id: "new", label: "New project" },
          ]}
        />
        {!home && homeError ? (
          <View style={styles.homeError} accessibilityRole="alert">
            <Text style={styles.homeErrorTitle}>Couldn't list the folders on {host?.name ?? "the machine"}.</Text>
            <Text style={styles.muted}>{homeError}</Text>
            <Pressable onPress={() => setTries((n) => n + 1)} style={({ pressed }) => [styles.retry, pressed && { opacity: 0.7 }]} accessibilityRole="button">
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        ) : !home ? (
          <View style={styles.wait}>
            <ActivityIndicator color={C.muted} />
            <Text style={styles.muted}>{up ? "Reading its folders…" : `Connecting to ${host?.name ?? "the machine"}…`}</Text>
          </View>
        ) : mode === "folder" || picking ? (
          <FolderBrowser
            key={`${hostId}-${mode}-${picking}`}
            hostId={hostId ?? ""}
            machine={host?.name ?? "the machine"}
            home={home}
            start={picking ? (parent ?? home.path) : defaultParent(home, projectsFolder)}
            projectsFolder={projectsFolder}
            onListing={onListing}
          />
        ) : (
          <>
            {mode === "clone" ? (
              <>
                <Text style={styles.label}>Repository</Text>
                <TextInput
                  value={url}
                  onChangeText={setUrl}
                  placeholder="owner/repo or a git URL"
                  placeholderTextColor={C.faint}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  returnKeyType="go"
                  onSubmitEditing={go}
                  style={styles.input}
                  accessibilityLabel="Repository"
                />
                <Text style={styles.muted}>A GitHub owner/repo clones from github.com. It clones without asking for a password, so a private repo needs the machine's git to be signed in.</Text>
              </>
            ) : (
              <>
                <Text style={styles.label}>Name</Text>
                <TextInput
                  value={name}
                  onChangeText={setName}
                  placeholder="garden-planner"
                  placeholderTextColor={C.faint}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="go"
                  onSubmitEditing={go}
                  style={styles.input}
                  accessibilityLabel="Name"
                />
                {problem ? <Text style={styles.error}>{problem}</Text> : <Text style={styles.muted}>A new folder with git init in it.</Text>}
              </>
            )}
            <Text style={styles.label}>In</Text>
            <Pressable onPress={() => setPicking(true)} style={({ pressed }) => [styles.parent, pressed && { backgroundColor: C.press }]} accessibilityRole="button" accessibilityLabel={`Folder ${parent ?? ""}. Change`}>
              <Text style={styles.path} numberOfLines={1}>
                {parent ? tilde(parent) : "…"}
              </Text>
              <Text style={styles.change}>Change</Text>
            </Pressable>
          </>
        )}
        {cloning ? (
          <View style={styles.progress} accessibilityRole="progressbar" accessibilityLabel={cloning.line} accessibilityValue={cloning.percent == null ? undefined : { min: 0, max: 100, now: cloning.percent }}>
            <Text style={styles.progressLine}>{cloning.line}</Text>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${cloning.percent ?? 0}%` }]} />
            </View>
          </View>
        ) : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {up && !daemon && home ? <Text style={styles.muted}>nebula isn't answering on {host?.name}, so nothing can be added yet.</Text> : null}
      </ScrollView>
      <View style={[styles.foot, { paddingBottom: insets.bottom + 12 }]}>
        {picking && (
          <Pressable onPress={() => setPicking(false)} style={[styles.go, styles.cancel]} accessibilityRole="button">
            <Text style={[styles.goText, { color: C.text }]}>Cancel</Text>
          </Pressable>
        )}
        {cloning && !picking && (
          <Pressable onPress={cloning.cancel} style={({ pressed }) => [styles.go, styles.cancel, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel="Cancel the clone">
            <Text style={[styles.goText, { color: C.text }]}>Cancel</Text>
          </Pressable>
        )}
        <Pressable
          disabled={picking ? !here : !can}
          onPress={() => {
            if (!picking) return go();
            setParent(here!.path);
            setPicking(false);
          }}
          style={[styles.go, quiet && styles.quiet, (picking ? !here : !can) && { opacity: 0.4 }]}
          accessibilityRole="button"
        >
          {busy ? (
            <View style={styles.busy}>
              <ActivityIndicator color={quiet ? C.accent : C.accentInk} />
              <Text style={[styles.goText, quiet && { color: C.accent }]}>{busy}</Text>
            </View>
          ) : (
            <Text style={[styles.goText, quiet && { color: C.accent }]}>{label}</Text>
          )}
        </Pressable>
      </View>
      <Sheet
        open={!!ask}
        title={ask ? ASK[ask.kind].title : undefined}
        onClose={() => setAsk(null)}
        groups={ask ? [[{ label: ASK[ask.kind].confirm, onPress: () => void run("Adding…", () => register(ask.path, true)) }]] : undefined}
      >
        {ask ? <Text style={styles.ask}>{ASK[ask.kind].body(tilde(ask.path))}</Text> : null}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 20, gap: 12, backgroundColor: C.night, flexGrow: 1 },
  label: { color: C.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6, marginTop: 4 },
  muted: { color: C.faint, fontSize: 13, lineHeight: 18 },
  wait: { flexDirection: "row", gap: 10, alignItems: "center", paddingVertical: 20 },
  homeError: { backgroundColor: C.panel, borderRadius: R.card, padding: 16, gap: 6 },
  homeErrorTitle: { color: C.text, fontSize: 16, fontWeight: "600" },
  retry: { alignSelf: "flex-start", backgroundColor: C.accent, borderRadius: R.pill, paddingHorizontal: 16, paddingVertical: 8, marginTop: 6 },
  retryText: { color: C.accentInk, fontSize: 15, fontWeight: "600" },
  input: { color: C.text, fontSize: 16, backgroundColor: C.panel, borderRadius: R.card, paddingHorizontal: 14, minHeight: 48 },
  parent: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: C.panel, borderRadius: R.card, paddingHorizontal: 14, minHeight: 48 },
  path: { color: C.text, fontFamily: MONO, fontSize: 14, flex: 1 },
  change: { color: C.accent, fontSize: 15 },
  progress: { gap: 8, paddingVertical: 4 },
  progressLine: { color: C.text, fontSize: 15, fontVariant: ["tabular-nums"] },
  track: { height: 6, borderRadius: 3, backgroundColor: C.raised, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3, backgroundColor: C.accent },
  error: { color: C.error, fontSize: 15, lineHeight: 20 },
  foot: { flexDirection: "row", gap: 10, paddingHorizontal: 20, paddingTop: 10, backgroundColor: C.night, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  go: { flex: 1, backgroundColor: C.accent, borderRadius: R.pill, alignItems: "center", justifyContent: "center", minHeight: 50 },
  cancel: { backgroundColor: C.raised, flex: 0.6 },
  quiet: { backgroundColor: "transparent", borderWidth: 1.5, borderColor: C.accent },
  busy: { flexDirection: "row", gap: 10, alignItems: "center" },
  goText: { color: C.accentInk, fontSize: 17, fontWeight: "700" },
  ask: { color: C.text, fontSize: 16, lineHeight: 22, paddingHorizontal: 6, marginBottom: 14 },
});
