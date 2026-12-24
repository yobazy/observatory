// New task (S70), as Orca's new workspace: the project (one entry however
// many machines have it), the task, then where it runs, a new worktree or a
// checkout it has, which agent or a plain terminal. Everything but the task
// has a default, so open · type or dictate · Start is enough; each row opens
// its choices under it. Round 1: it opens on the project it came from, else
// the draft's, else the one last started in or read (taskMemory.ts), with
// that project's last machine, place and agent picked; what's typed is kept
// if you leave before Start; and Start rides above the keyboard. Start
// waits for that machine, reads Settings › Agents and the branches if they
// hadn't come in, makes the worktree, then starts the agent or the terminal
// and opens it (startTask.ts). Round 2: once you type or pick, what's shown
// stays put as projects, origins and the stored memory come in; a draft
// fills the form only in its own project (or from the tab bar); and a Start
// that finishes after you've left says so in a toast instead of taking you.
// Round 3: a draft per project, so typing, picking or starting in one never
// touches another's; picking a project shows its own draft, or takes what's
// typed along when it has none; a picked project that's gone says so rather
// than giving way to the first; a failed Start keeps the worktree it made
// with the draft, and its toast leads back to the form. Round 3 review:
// while Start runs nothing can be picked (a project picked then would take
// its worktree), a failed one's draft is written at once, and there's only
// ever one form (Edit brings it back rather than opening a second).
// Photos and videos go up from the form (attachments.ts) and are kept with
// its project's draft. Start doesn't wait for them: the thread starts with
// nothing said, and its machine gives it the task once they're there
// (held.ts), with the phone locked too. An older machine can't: there Start
// waits for them.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, InputAccessoryView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router, Stack, useIsFocused, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AgentKind } from "@shared/nebula/types";
import { KIND_LABEL } from "@shared/nebula/harnesses";
import { getApp, liveOf, useApp } from "@/nebula/store";
import { conn, errText, whenReady } from "@/nebula/client";
import { toast } from "@/nebula/toast";
import { usedHost } from "@/nebula/boot";
import { defaultHost, useMachines, useProjectGroups } from "@/nebula/fleet";
import { terminalHref, threadHref } from "@/nebula/routes";
import type { Location, ProjectGroup } from "@/nebula/projectGroups";
import { baseFor, checkouts, freeBranch, kindsOffered, wantedBranch } from "@/nebula/newTask";
import { startTask, StartError, type StartWhat } from "@/nebula/startTask";
import { newWorktree } from "@/nebula/worktrees";
import { afterStart, draftOf, habitOf, openOn, placeFor, runFor, type At, type DraftText } from "@/nebula/taskMemory";
import { flushDraft, keepDraft, updateTaskMemory, useTaskMemory } from "@/nebula/useTaskMemory";
import { Option, PickGroup, PickRow } from "@/components/PickRow";
import { ProjectMark } from "@/components/ProjectMark";
import { AttachButton, Attached } from "@/components/Attach";
import { adopt, allUp, claim, formKey, moveForm, notUp, release, unsentOf, useAttachments } from "@/nebula/attachments";
import { askHolds } from "@/nebula/held";
import { enqueue } from "@/nebula/outbox";
import { shellQuote, withPath } from "@shared/nebula/drafts";
import { Mic, useDictation } from "@/components/Mic";
import { withHeard } from "@/lib/dictation";
import { haptic } from "@/lib/haptics";
import { markStarted } from "@/lib/joy";
import { C, MONO, R, SLOP, T, TAP } from "@/theme";

type Settings = Record<string, unknown>;
type Run = AgentKind | "terminal";
type Row = "project" | "runOn" | "where" | "base" | "agent";
const NEW = "new";
/** Ties the task box to the bar iOS shows over the keyboard. */
const KEYS_BAR = "new-task-keys";

const sameAt = (l: At, sel: At | null) => !!sel && l.hostId === sel.hostId && l.projectId === sel.projectId;
const placeOf = (l: At): At => ({ hostId: l.hostId, projectId: l.projectId });

export default function NewTask() {
  // S96: Tasks' Up next opens it with an idea written in (`task`).
  const params = useLocalSearchParams<{ project?: string; host?: string; task?: string }>();
  const insets = useSafeAreaInsets();
  const groups = useProjectGroups();
  const machines = useMachines();
  const hosts = useApp((s) => s.hosts);
  const [prefer] = useState(() => defaultHost(getApp(), params.host));

  const { memory, loaded } = useTaskMemory();
  const from = params.project && params.host ? { hostId: params.host, projectId: params.project } : null;
  // What you picked here; until then, where it came from or what it remembers.
  const [picked, setPicked] = useState<At | null>(() => (params.task && from ? from : null));
  const sel = picked ?? openOn(groups, from, memory);
  // Held while Start runs: switching machines empties the list a moment.
  const [pinned, setPinned] = useState<{ group: ProjectGroup; at: Location } | null>(null);
  const found = groups.find((g) => g.locations.some((l) => sameAt(l, sel)));
  // A project you picked (or typed in) that's left the list stays shown,
  // saying it's gone, with Start off until another is picked; only a form
  // nobody has touched takes the first project instead.
  const shown = useRef<{ group: ProjectGroup; at: Location } | null>(null);
  const gone = !pinned && !!picked && !found && !!shown.current;
  const group = pinned?.group ?? (gone ? shown.current!.group : (found ?? groups[0]));
  const habit = group ? habitOf(memory, group) : undefined;
  // A remembered place not reached now gives way to one that is; one you
  // came from or picked stays, saying it isn't reached.
  const named = group?.locations.find((l) => sameAt(l, sel) && (l.online || !!picked || sameAt(l, from)));
  const at = pinned?.at ?? (gone ? shown.current!.at : group ? (named ?? placeFor(group, habit, prefer)) : null);
  if (group && at && !gone) shown.current = { group, at };
  const dictation = useDictation(at?.hostId);
  const world = machines.find((m) => m.hostId === at?.hostId)?.world;
  const allTrees = useMemo(() => Object.values(world?.worktrees ?? {}), [world]);
  const trees = useMemo(() => (at ? checkouts(allTrees, at.projectId) : []), [allTrees, at]);

  const [settingsBy, setSettingsBy] = useState<Record<string, Settings>>({});
  const [localBy, setLocalBy] = useState<Record<string, string[]>>({});
  // The project's draft, when the form opens with the memory in.
  // An idea brought in stands in for it: the form is on that idea, not the draft.
  const [first] = useState(() => (loaded && !params.task ? draftOf(memory, group) : null));
  // null: the habit's (the main checkout, or a new worktree).
  const [where, setWhere] = useState<string | null>(first?.worktree ?? null);
  const [typed, setTyped] = useState(first?.branch ?? "");
  const [base, setBase] = useState<string | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [task, setTask] = useState(params.task ?? first?.task ?? "");
  // A worktree a failed Start made: picked for the retry, and kept with the draft.
  const [made, setMade] = useState<string | null>(first?.worktree ?? null);
  const [open, setOpen] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The place whose draft this form's text is (where it came from or was last kept).
  const owner = useRef<At | null>(first?.at ?? null);

  const atKey = at ? `${at.hostId}\n${at.projectId}` : "";
  // Each machine's Settings › Agents, and the project's branches there.
  useEffect(() => {
    if (!at?.online || settingsBy[at.hostId]) return;
    const id = at.hostId;
    void conn(id)
      .invoke<Settings>("read_settings")
      .then(
        (s) => setSettingsBy((m) => ({ ...m, [id]: s ?? {} })),
        () => {},
      );
  }, [at?.hostId, at?.online, settingsBy]);
  useEffect(() => {
    if (!at?.online) return;
    const key = atKey;
    void conn(at.hostId)
      .invoke<string[]>("local_branches", { repo: at.path })
      .then(
        (b) => setLocalBy((m) => ({ ...m, [key]: b ?? [] })),
        () => {},
      );
  }, [atKey, at?.online]);
  // Typed or picked here: from then on what's shown stays put (the project,
  // its machine, the place) rather than moving as projects, origins and the
  // stored memory come in, and what's typed is kept.
  const touched = useRef(!!params.task);
  // Until then the form shows the draft of the project it's on (none:
  // empty), as projects and the stored copy come in and move it; never
  // another project's. A pick sets these itself (moveTo).
  const showing = useRef(`${first ? `${group?.key}|${atKey}` : ""}`);
  useLayoutEffect(() => {
    if (touched.current || pinned || !loaded || !group) return;
    const key = `${group.key}|${atKey}`;
    if (showing.current === key) return;
    showing.current = key;
    const d = draftOf(memory, group);
    owner.current = d?.at ?? null;
    setTask(d?.task ?? "");
    setTyped(d?.branch ?? "");
    setWhere(d?.worktree ?? null);
    setMade(d?.worktree ?? null);
    setBase(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, group?.key, atKey]);

  const settings = (at && settingsBy[at.hostId]) ?? {};
  const kinds = kindsOffered(settings);
  const chosen: Run = run ?? runFor(habit, kinds);
  const local = localBy[atKey] ?? [];
  const main = trees.find((t) => t.is_main);
  const wherePicked = where ?? (habit?.where === "main" && main ? main.id : NEW);
  const checkout = wherePicked === NEW ? null : (trees.find((t) => t.id === wherePicked) ?? null);
  const isNew = !checkout;
  const branch = at ? freeBranch(wantedBranch(task, typed), allTrees, at.projectId, local) : "";
  const defaultBase = baseFor(settings, null) ?? main?.branch ?? "the default branch";
  const form = group ? formKey(group.key) : "";
  useAttachments();
  const files = at ? unsentOf(`${at.hostId}/${form}`) : [];
  // Left on another machine (the draft's last place): they go up to this one.
  useEffect(() => {
    if (form && at && !busy) moveForm(form, form, at.hostId);
  }, [form, at?.hostId, busy]);
  const ready = !!at && at.online && !busy && !gone && (!isNew || !!branch);
  const toggle = (r: Row) => setOpen((o) => (o === r || (r === "where" && o === "base") ? null : r));
  const others = group ? hosts.filter((h) => !group.locations.some((l) => l.hostId === h.id)) : [];

  const touch = () => {
    if (touched.current) return;
    touched.current = true;
    if (!picked && at) setPicked(placeOf(at));
    if (where === null) setWhere(wherePicked);
  };
  // The made worktree goes with the draft while it's the one picked.
  const keptTree = made && wherePicked === made ? made : undefined;
  // What it replaces when kept for `to`: the place it was kept for before,
  // and the project's other machines (one draft a project).
  const clearFor = (g: ProjectGroup, to: At) => [...(owner.current && !sameAt(owner.current, to) ? [owner.current] : []), ...g.locations.filter((l) => !sameAt(l, to)).map(placeOf)];
  // What's typed is kept until Start, so leaving the form loses nothing:
  // with the project and machine it's for, as shown. Only on a key or a
  // pick: opening the form, or picking with nothing typed, writes nothing.
  const keep = (d: DraftText, to: At | null = at, g: ProjectGroup | undefined = group) => {
    if (!to || !g) return;
    keepDraft(placeOf(to), d, clearFor(g, to));
    owner.current = placeOf(to);
  };
  const typeTask = (t: string) => {
    touch();
    setTask(t);
    keep({ task: t, branch: typed, worktree: keptTree });
  };
  // One Start at a time: the header's and the keyboard bar's, tapped twice
  // before the spinner shows, would start two. While it runs nothing is
  // picked: the form stays on the place it's starting in.
  const starting = useRef(false);
  // A checkout picked: the made worktree stays with the draft only while it's the one.
  const pickWhere = (id: string) => {
    if (starting.current) return;
    touch();
    setWhere(id);
    if (made) keep({ task, branch: typed, worktree: id === made ? made : undefined });
  };
  // Another project or machine. Another project with a draft of its own
  // shows that (what's typed here stays kept where it was); else what's
  // typed goes along to it.
  const moveTo = (g: ProjectGroup, to: Location) => {
    if (starting.current) return;
    touched.current = true;
    setOpen(null);
    setPicked(placeOf(to));
    setBase(null);
    setMade(null);
    const theirs = group && g.key !== group.key ? draftOf(memory, g) : null;
    if (theirs) {
      owner.current = theirs.at;
      setTask(theirs.task);
      setTyped(theirs.branch);
      setWhere(theirs.worktree ?? null);
      setMade(theirs.worktree ?? null);
      return;
    }
    setWhere(null);
    if (group) moveForm(formKey(group.key), formKey(g.key), to.hostId);
    if (task.trim() || typed.trim()) keep({ task, branch: typed }, to, g);
  };

  // A Start that ends after you've left the form (Back, the tab bar) says
  // so in a toast rather than taking you from where you went.
  const focused = useIsFocused();
  const here = useRef(true);
  here.current = focused;
  useEffect(
    () => () => {
      here.current = false;
    },
    [],
  );

  const setUpOn = (hostId: string) => {
    if (!group?.source) return;
    router.replace({ pathname: "/add", params: { clone: group.source, host: hostId } });
  };

  const start = async () => {
    if (!ready || !at || !group || starting.current) return;
    const carried = chosen === "terminal" ? [] : files;
    const bad = carried.find((f) => f.state === "failed");
    if (bad) {
      haptic.warn();
      return setError(`${notUp(bad)}. Tap it to try again, or × to leave it out.`);
    }
    const ids = carried.map((f) => f.id);
    starting.current = true;
    const place = placeOf(at);
    setPicked(place);
    setPinned({ group, at });
    setBusy(true);
    setError("");
    setOpen(null);
    haptic.press();
    // Kept as typed until it's started: a Start that fails, or never ends, loses nothing.
    flushDraft();
    // The form goes once it opens what started; until then it comes back.
    let leaving = false;
    try {
      // Their paths go in the task when they're up already, or have to be.
      const later = carried.some((f) => f.state !== "done") && (await whenReady(at.hostId).then(() => askHolds(at.hostId))) === true;
      const said = later ? "" : (await allUp(ids)).map(shellQuote).reduce(withPath, task);
      // Started before they came in: Settings › Agents and the branches
      // taken are read once the machine is reached, so the model and a
      // free branch name are the right ones (startTask.ts).
      const started = await startTask(
        {
          hostId: at.hostId,
          hostName: at.hostName,
          settings: settingsBy[at.hostId] ?? null,
          branches: checkout ? [] : (localBy[atKey] ?? null),
          repo: at.path,
          what: (settingsNow, localNow): StartWhat => {
            const runNow: Run = run ?? runFor(habit, kindsOffered(settingsNow));
            return {
              project: at.projectId,
              where: checkout ? { worktree: checkout.id } : { branch: freeBranch(wantedBranch(task, typed), allTrees, at.projectId, localNow), base: baseFor(settingsNow, base) },
              run: runNow === "terminal" ? "terminal" : { kind: runNow },
              prompt: said,
            };
          },
        },
        {
          whenReady: (id) => whenReady(id),
          read: (cmd, args) => conn(at.hostId).invoke(cmd, args),
          newWorktree: (project, branch, base) => newWorktree(at.hostId, project, branch, base),
          request: (variant, body) => conn(at.hostId).request(variant, body),
          namesIn: (w) =>
            Object.values(liveOf(getApp(), at.hostId).world.agents)
              .filter((a) => a.worktree_id === w)
              .map((a) => a.name),
        },
      );
      if (ids.length && "thread" in started) {
        if (later) {
          adopt(ids, started.thread);
          const fresh = { id: started.thread, status: "fresh" as const, archived: false, status_changed_at: Date.now() };
          claim(ids, enqueue(at.hostId, fresh, task, { policy: "now", via: "new", attach: ids }).id);
        } else release(ids);
      }
      haptic.ok();
      usedHost(at.hostId);
      // Next time in this project: this machine, this kind of place, this agent.
      void updateTaskMemory((m) => afterStart(m, place, { where: checkout?.is_main ? "main" : "new", run: started.run }, Date.now()));
      const href = "thread" in started ? threadHref(at.hostId, started.thread) : terminalHref(at.hostId, started.terminal, "terminal");
      if (!here.current) {
        // Left but still open under what you went to: empty, as a new form would be.
        owner.current = null;
        setTask("");
        setTyped("");
        setMade(null);
        const what = "thread" in started ? `Started ${started.name}` : "Opened a terminal";
        toast(`${what} in ${group.name}`, 6_000, false, { label: "Open", run: () => router.push(href) });
        return;
      }
      if ("thread" in started) markStarted(`${at.hostId}/${started.thread}`); // S82: it lands with a pulse
      leaving = true;
      router.replace(href);
    } catch (e) {
      haptic.warn();
      // The worktree it made stays, kept with the draft: the retry starts in it.
      const tree = e instanceof StartError && e.worktree ? e.worktree : keptTree;
      if (tree) {
        setWhere(tree);
        setMade(tree);
      }
      setError(errText(e));
      // For the place it ran in, and written now: Edit on the toast reads it.
      keep({ task, branch: typed, worktree: tree }, place, group);
      flushDraft();
      // Left: the toast leads back to the form, on this project and machine,
      // where the draft (and the worktree it made) fill it again.
      if (!here.current)
        toast(`Didn't start in ${group.name}: ${errText(e)}`, 6_000, false, {
          label: "Edit",
          keep: true,
          run: () => router.push({ pathname: "/new", params: { project: at.projectId, host: at.hostId } }),
        });
    } finally {
      if (!leaving) {
        starting.current = false;
        setPinned(null);
        setBusy(false);
      }
    }
  };

  // Start is in the header, and on iOS on a bar over the keyboard too.
  const startButton = (
    <Pressable disabled={!ready} onPress={() => void start()} hitSlop={SLOP} accessibilityRole="button" accessibilityLabel={busy ? "Starting" : "Start"}>
      {busy ? <ActivityIndicator color={C.accent} style={styles.headBusy} /> : <Text style={[styles.headStart, !ready && { opacity: 0.4 }]}>Start</Text>}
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

  const startLabel = hosts.length > 1 ? `Start on ${at.hostName}` : "Start";
  // Until Settings › Agents are in, the agent Start would use isn't known
  // (a guess could differ): said as pending rather than guessed.
  const agentKnown = !!run || chosen === "terminal" || !!settingsBy[at.hostId];
  const agentLabel = chosen === "terminal" ? "Terminal only" : agentKnown ? KIND_LABEL[chosen] : "Your default agent…";
  // Said in place of the error, and on the keyboard bar.
  const goneNote = gone ? `${group.name} is gone from ${at.hostName}. Pick another project to start in.` : "";
  const problem = error || goneNote;
  // Said on the bar over the keyboard, so what Start does is in view.
  const summary = [
    group.name,
    hosts.length > 1 ? at.hostName : null,
    checkout ? (checkout.is_main ? "main checkout" : checkout.branch) : "new worktree",
    chosen === "terminal" ? "terminal" : agentLabel,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <ScrollView contentContainerStyle={[styles.wrap, { paddingBottom: insets.bottom + 20 }]} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Stack.Screen options={{ headerRight: () => startButton }} />
      <PickGroup>
        <PickRow
          first
          label="Project"
          value={group.name}
          icon={<ProjectMark name={group.name} places={group.locations.map((l) => ({ hostId: l.hostId, path: l.path }))} size={22} />}
          open={open === "project"}
          onPress={!busy && groups.length > 1 ? () => toggle("project") : undefined}
        >
          {groups.map((g) => (
            <Option
              key={g.key}
              label={g.name}
              icon={<ProjectMark name={g.name} places={g.locations.map((l) => ({ hostId: l.hostId, path: l.path }))} size={24} />}
              detail={g.locations.map((l) => l.hostName).join(" · ")}
              on={g.key === group.key}
              onPress={() => moveTo(g, placeFor(g, habitOf(memory, g), prefer))}
            />
          ))}
        </PickRow>
      </PickGroup>

      {chosen === "terminal" ? (
        <Text style={styles.muted}>
          Opens a shell in {checkout ? checkout.branch : `the new worktree ${branch}`} on {at.hostName}.
        </Text>
      ) : (
        <View>
          <TextInput
            value={task}
            onChangeText={typeTask}
            editable={!busy}
            placeholder="What should it do?"
            placeholderTextColor={C.faint}
            multiline
            autoFocus
            style={styles.prompt}
            accessibilityLabel="Task"
            inputAccessoryViewID={Platform.OS === "ios" ? KEYS_BAR : undefined}
          />
          {dictation && (
            <View style={styles.mic}>
              <Mic hostId={at.hostId} size={36} onText={(heard) => !busy && typeTask(withHeard(task, heard))} />
            </View>
          )}
          <View style={styles.attach}>
            <AttachButton hostId={at.hostId} agentId={form} size={36} title="Attach to the task" disabled={busy || gone} />
          </View>
        </View>
      )}
      {chosen === "terminal" ? null : <Attached hostId={at.hostId} agentId={form} draft="" flush locked={busy} />}
      <PickGroup>
        <PickRow
          first
          label="Run on"
          value={at.online ? at.hostName : `${at.hostName} (not reached)`}
          open={open === "runOn"}
          onPress={!busy && (group.locations.length > 1 || (others.length && group.source)) ? () => toggle("runOn") : undefined}
        >
          {group.locations.map((l) => (
            <Option
              key={`${l.hostId}-${l.projectId}`}
              label={l.hostName}
              detail={!l.online ? "Not reached now" : l.path}
              on={sameAt(l, { hostId: at.hostId, projectId: at.projectId })}
              disabled={!l.online}
              onPress={() => moveTo(group, l)}
            />
          ))}
          {group.source ? others.map((h) => <Option key={h.id} accent label={`Set up on ${h.name}`} detail={`Clone ${group.source}`} onPress={() => setUpOn(h.id)} />) : null}
        </PickRow>
        <PickRow
          label="Where"
          value={checkout ? (checkout.is_main ? `${checkout.branch} (main)` : checkout.branch) : `New worktree · ${branch}`}
          open={open === "where" || open === "base"}
          onPress={busy ? undefined : () => toggle("where")}
        >
          <Option label="New worktree" detail={`${branch} from ${base ?? defaultBase}`} on={isNew} onPress={() => pickWhere(NEW)} />
          {isNew ? (
            <View style={styles.fields}>
              <Text style={styles.fieldLabel}>Branch</Text>
              <TextInput
                value={typed}
                onChangeText={(t) => {
                  touch();
                  setTyped(t);
                  keep({ task, branch: t, worktree: keptTree });
                }}
                editable={!busy}
                placeholder={`Automatic: ${branch}`}
                placeholderTextColor={C.faint}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.field}
                accessibilityLabel="Branch"
                inputAccessoryViewID={Platform.OS === "ios" ? KEYS_BAR : undefined}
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
            <Option key={t.id} label={t.is_main ? `${t.branch} (main)` : t.branch} detail="Existing checkout" on={t.id === checkout?.id} onPress={() => (pickWhere(t.id), setOpen(null))} />
          ))}
        </PickRow>
        <PickRow label="Agent" value={agentLabel} open={open === "agent"} onPress={busy ? undefined : () => toggle("agent")}>
          {kinds.map((k, i) => (
            <Option key={k} label={KIND_LABEL[k]} detail={i === 0 ? "Your default" : undefined} on={chosen === k} onPress={() => (setRun(k), setOpen(null))} />
          ))}
          <Option label="Terminal only" detail="A shell in the checkout, no agent" on={chosen === "terminal"} onPress={() => (setRun("terminal"), setOpen(null))} />
        </PickRow>
      </PickGroup>

      {problem ? <Text style={styles.error}>{problem}</Text> : null}
      {Platform.OS === "ios" ? (
        // Its placeholder in the form is meant to stay hidden, but React Native
        // shows a reused one (the form's second opening on), painted over the
        // Project row. The bar itself is drawn apart, so this doesn't fade it.
        <InputAccessoryView nativeID={KEYS_BAR} backgroundColor={C.panel} style={styles.keysPlaceholder}>
          <View style={styles.keysBar}>
            {/* A failed Start says why here too: the form's own line is under the keyboard. */}
            {problem ? (
              <Text style={[styles.keysSummary, styles.keysError]} numberOfLines={2} accessibilityLiveRegion="polite">
                {problem}
              </Text>
            ) : (
              <Text style={styles.keysSummary} numberOfLines={1}>
                {summary}
              </Text>
            )}
            <Pressable disabled={!ready} onPress={() => void start()} style={[styles.keysGo, !ready && { opacity: 0.4 }]} accessibilityRole="button" accessibilityLabel={startLabel}>
              {busy ? <ActivityIndicator color={C.accentInk} /> : <Text style={styles.keysGoText}>Start</Text>}
            </Pressable>
          </View>
        </InputAccessoryView>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, gap: 12, backgroundColor: C.night, flexGrow: 1 },
  empty: { justifyContent: "center", alignItems: "center", gap: 14, padding: 28 },
  emptyTitle: { color: C.text, fontSize: T.heading, fontWeight: "600" },
  fields: { paddingLeft: 36, paddingRight: 14, paddingVertical: 6, gap: 6 },
  fieldLabel: { color: C.muted, fontSize: T.note, fontWeight: "600" },
  field: { color: C.text, fontSize: T.body, fontFamily: MONO, backgroundColor: C.panel, borderRadius: R.row, paddingHorizontal: 12, paddingVertical: 10 },
  baseRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: TAP },
  baseValue: { flex: 1, color: C.text, fontSize: T.label, fontFamily: MONO, textAlign: "right" },
  chev: { color: C.faint, fontSize: T.chevron, width: 14, textAlign: "center" },
  prompt: {
    color: C.text,
    fontSize: T.body,
    lineHeight: 22,
    backgroundColor: C.panel,
    borderRadius: R.card,
    padding: 14,
    paddingBottom: 48,
    minHeight: 120,
    textAlignVertical: "top",
  },
  mic: { position: "absolute", right: 8, bottom: 8 },
  attach: { position: "absolute", left: 8, bottom: 8 },
  headStart: { color: C.accent, fontSize: T.title, fontWeight: "600", paddingHorizontal: 6 },
  headBusy: { paddingHorizontal: 12 },
  muted: { color: C.faint, fontSize: T.small, lineHeight: 20 },
  error: { color: C.error, fontSize: T.label, lineHeight: 21 },
  keysPlaceholder: { opacity: 0 },
  keysBar: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  keysSummary: { flex: 1, color: C.muted, fontSize: T.small },
  keysError: { color: C.error },
  keysGo: { backgroundColor: C.accent, borderRadius: R.pill, minHeight: TAP, minWidth: 88, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  keysGoText: { color: C.accentInk, fontSize: T.body, fontWeight: "700" },
  go: { backgroundColor: C.accent, borderRadius: R.pill, alignItems: "center", justifyContent: "center", minHeight: 50, paddingHorizontal: 24, alignSelf: "stretch" },
  goText: { color: C.accentInk, fontSize: T.title, fontWeight: "700" },
});
