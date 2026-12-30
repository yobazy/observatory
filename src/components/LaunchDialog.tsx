import { geminiTask, type GeminiStart } from "../nebula/gemini";
import { isChats } from "../nebula/chats";
import { useEffect, useMemo, useRef, useState } from "react";
import { readPresets, readSettings, request } from "../nebula/client";
import { createAgent, defaultKind, enabledKinds } from "../nebula/actions";
import { flash, getState, listedProject, setState, sortedProjects, useAppState } from "../nebula/store";
import { attemptBranches, fanOut, openCompare } from "../nebula/fanout";
import { taskBranch } from "../nebula/branches";
import { queueNewTask } from "../nebula/batch";
import { machineWords, sentence, useWaitFor } from "../nebula/launchRoom";
import { withAskLine } from "../nebula/leadAsk";
import { newWorktree, worktreeRow } from "../nebula/worktrees";
import { track, trackStart, useMetricsScreen } from "../nebula/metricsDesktop";
import { askLineNow } from "../nebula/leadRunner";
import { kickBatches } from "../nebula/batchRunner";
import { careOf, type CareLevel } from "../nebula/care";
import { allCards, useCards } from "../nebula/cards";
import { newThreadCare } from "../nebula/threadCare";
import type { AgentKind, AgentPreset } from "../nebula/types";
import type { Origin } from "../nebula/lineage";
import { Scrim } from "./Scrim";
import { IssueLinked, IssueResults, useIssuePicker } from "./IssueResults";
import { issueBranch, issuePrompt } from "../nebula/issues";
import { NotSetUp, PushHint, RunOnOffline, useRunOn, useSettingsOn } from "./RunOnField";
import { settingsThere } from "../nebula/harnesses";
import { AgentMissing } from "./AgentMissing";
import { useFrom } from "./StartFrom";
import { NewTree, useTaken } from "./launch/NewTree";
import { LaunchTitle } from "./launch/PickTitle";
import { recordStack } from "../nebula/stacks";
import { FanOutFields } from "./FanOutFields";
import { StartModel } from "./StartModel";
import { isPicked, type Picked } from "../nebula/startModel";
import { GeminiModel, RunLine } from "./launch/RunLine";
import { useGrow } from "./launch/useGrow";
import { useTaskDrop } from "./launch/useTaskDrop";
import { tabLoop } from "./launch/useTabLoop";
import { LaunchFoot } from "./launch/LaunchFoot";
import { FAN_OUT, NEW_WORKTREE } from "../nebula/runLine";
import { lastUsed, openingKind, opensFresh, picked as pickedHere, rememberUsed } from "../nebula/taskDefaults";
import { repoKey } from "../nebula/remote";
import { KIND_LABEL } from "../nebula/status";
import { AlreadyOn, CaptureLinks, NO_EXTRAS, TaskMore, type Extras } from "./TaskMore";
import { draftFor, threadOnIssue } from "../nebula/taskExtras";
import { useTaskDraft } from "./useTaskDraft";
import { useTopEscape } from "./useTopEscape";
import { hasSetup } from "../nebula/workspaceHooks";
import { setBranchNote, setThreadCare } from "../nebula/organize";

const MAX_ATTEMPTS = 6;

type Settings = Record<string, unknown>;

export function LaunchDialog({
  initialWorktree,
  seed,
  onClose,
  pickProject = false,
  onDispatch,
  onSaveIdea,
  initial,
  onStarted,
  workspace,
  moving,
  handoff,
}: {
  initialWorktree: string | null;
  /** A task another project's agent handed over by link (handoff.ts). */
  handoff?: { projectId: string | null; named: string | null; prompt: string; from: string; made?: string } | null;
  /** Let the project be picked here, as quick capture does from anywhere. */
  pickProject?: boolean;
  /** Duplicate's starting point: the task and harness to begin from. */
  seed?: import("./RowMenu").Seed | null;
  onClose: () => void;
  /** Offer Dispatch instead, as quick capture does: what's typed so far goes with it. */
  onDispatch?: (text: string) => void;
  /** Offer to keep it as an idea instead of starting it (quick capture):
   *  the project picked here, or null when none was. */
  onSaveIdea?: (text: string, projectId: string | null) => void;
  /** The task to start with, in this project: an idea being started. */
  initial?: { task: string; projectId: string | null; ideaId: string; gemini?: GeminiStart } | null;
  /** The first thread started for an idea, Home or a workspace. */
  onStarted?: (agentId: string | null) => void;
  /** The workspace that thread joins, named in the title. */
  workspace?: string;
  /** The thread being moved here (moveThread.ts): archived once this starts, unless kept. */
  moving?: { agentId: string; name: string; origin?: Origin } | null;
}) {
  useMetricsScreen("new_task");
  const state = useAppState();
  const projects = useMemo(() => sortedProjects(state), [state]);
  // The project it opened on: ⌘3 or ⌘J under it mustn't move the task to
  // another repo. One that's gone falls back to the one that's open now.
  const [openedOn] = useState(state.selectedProject);
  const [pickedProject, setPickedProject] = useState<string | null>(handoff?.projectId ?? initial?.projectId ?? null);
  // A handed-over task whose project didn't match waits for you to pick one,
  // rather than starting in whichever project happens to be open.
  const unpicked = !!handoff && !handoff.projectId && !pickedProject && projects.length > 1;
  // Opened from a checkout (a project row's +, a branch's +): its project,
  // which needn't be the one that's open.
  const openedIn = initialWorktree ? state.worktrees[initialWorktree]?.project_id : undefined;
  const projectId =
    [pickedProject, openedIn && listedProject(state, openedIn)].find((id) => id && state.projects[id]) ??
    // Beside an open chat, a new task still goes to a project.
    [openedOn, state.selectedProject].find((id) => id && state.projects[id] && !isChats(state.projects[id])) ??
    projects[0]?.id ??
    null;
  const project = projectId ? state.projects[projectId] : undefined;
  const now = useRef(project);
  now.current = project;
  // What Default gives a thread started here: the project's care, else the app's.
  const cards = useCards();
  const inherited = newThreadCare(state, projectId, cards);

  // Which machine it runs on, and the project and checkouts there (S44).
  const [made, setMade] = useState(handoff?.made);
  const runOn = useRunOn(state, project, initialWorktree, made, initial?.gemini?.machine);
  const { choices, runProject, worktrees, cantRun } = runOn;

  const [settings, setSettings] = useState<Settings>({});
  const [loaded, setLoaded] = useState(false);
  // With the agents that are on only where it runs.
  const there = useSettingsOn(runOn.machine);
  const runSettings = useMemo(() => settingsThere(settings, there), [settings, there]);
  const enabled = enabledKinds(runSettings);
  const [saved, setPresets] = useState<AgentPreset[]>([]);
  const gemini = geminiTask(runOn.machine ? there : settings, saved);
  const [whereRaw, setWhere] = useState(initialWorktree ?? "");
  // A checkout on the machine picked; another machine's falls back to its first.
  const where =
    whereRaw === NEW_WORKTREE || whereRaw === FAN_OUT || worktrees.some((w) => w.id === whereRaw)
      ? whereRaw
      : (worktrees[0]?.id ?? NEW_WORKTREE);
  const [branch, setBranch] = useState("");
  const [branchTouched, setBranchTouched] = useState(false);
  const [kindRaw, setKind] = useState<AgentKind>(seed?.kind ?? "claude");
  // The agent it was on before taking the one offered (LimitSuggestion.tsx).
  const routedFrom = useRef<AgentKind>(undefined);
  const [kindsRaw, setKinds] = useState<AgentKind[]>([]);
  // One picked for another machine and off on this one falls back to the default.
  const offHere = (k: AgentKind) => loaded && k !== seed?.kind && k !== defaultKind(settings) && !enabled.includes(k);
  const kind = offHere(kindRaw) ? defaultKind(settings) : kindRaw;
  const kinds = kindsRaw.filter((k) => k === "custom" ? !!gemini.agent : !offHere(k));
  const [copies, setCopies] = useState(1);
  const openingGemini = initial?.gemini ?? seed?.gemini;
  const [preset, setPreset] = useState(openingGemini ? "Gemini" : "");
  // Typed here before and closed unstarted: it's kept for this project.
  const [task, setTask] = useState(seed?.task ?? handoff?.prompt ?? initial?.task ?? (projectId && !moving ? draftFor(projectId) : ""));
  const ownWords = !seed && !handoff && !initial && !moving;
  const draft = useTaskDraft(ownWords, projectId, task);
  // Name, note, skip setup, start another (TaskMore.tsx).
  const [extras, setExtras] = useState<Extras>(NO_EXTRAS);
  const [busy, setBusy] = useState(false);
  // What a Start is doing now, said beside the button.
  const [doing, setDoing] = useState("");
  // When it opened: a task with no words is named for it (branches.ts).
  const [openedAt] = useState(() => new Date());
  const [byHand, setByHand] = useState({ kind: false, where: false });
  const hand = useRef(byHand);
  hand.current = byHand;
  // A worktree made by a Start whose agent then failed: the next Start uses it.
  const madeTree = useRef<{ project: string; branch: string; id: string } | null>(null);
  const [keepOld, setKeepOld] = useState(false);
  // A moved thread keeps its care level.
  const [care, setCare] = useState<CareLevel | null>(() => (moving ? (careOf(state.prefs, moving.agentId) ?? null) : null));
  // This thread's own model and effort (S139), for the kind it was picked for.
  const [picked, setPicked] = useState<Picked & { kind?: AgentKind }>(openingGemini ? { kind: "custom", model: openingGemini.model } : {});
  const [error, setError] = useState<string | null>(null);
  const taskBox = useRef<HTMLTextAreaElement>(null);
  useGrow(taskBox, task);
  // A pasted issue link, #123 or #words: picking one fills the task from it.
  const issue = useIssuePicker(task, project?.repo_path ?? null, (d) => {
    setTask(issuePrompt(d));
    setBranchTouched(false);
    setWhere((w) => (w === FAN_OUT ? w : NEW_WORKTREE));
    taskBox.current?.focus();
  });
  useEffect(() => {
    void readSettings()
      .then((s) => {
        setSettings(s);
        setLoaded(true);
      })
      .catch(() => setKinds([seed?.kind ?? "claude"]));
    void readPresets()
      .then(setPresets)
      .catch(() => {});
    taskBox.current?.focus();
  }, [initialWorktree]);
  // The project now, which quick capture's picker may have changed meanwhile.
  useEffect(() => void (loaded && openOn(now.current, runSettings)), [loaded]);
  // Once the machine's own agents are read, the agent alone, which may be one
  // of them; where it starts stays as it is by now.
  useEffect(() => void (loaded && openOn(now.current, runSettings, true)), [there]);
  /** Start where the project's last task did (taskDefaults.ts): its agent,
   *  and a new worktree or not. A duplicate keeps its agent, and a task
   *  opened from a checkout stays in it. */
  function openOn(p: typeof project, s: Settings, kindOnly = false) {
    const last = p ? lastUsed(repoKey(p.repo_path)) : null;
    const opens = seed?.kind ?? openingKind(last, enabledKinds(s), defaultKind(s));
    // What's been picked in the box already stays picked.
    if (!hand.current.kind) ((routedFrom.current = undefined), setKind(opens), whereRaw !== FAN_OUT && setKinds([opens]));
    if (!kindOnly && !initialWorktree && !hand.current.where) setWhere(opensFresh(last, s.quick_prompt_new_worktree) ? NEW_WORKTREE : "");
  }

  function changeProject(to: string, justMade = false) {
    // One just made may be listed under this Mac's copy of it.
    const id = listedProject(getState(), to);
    setPickedProject(id);
    // It starts in the one made, not in another copy of it.
    setMade(justMade ? to : undefined);
    runOn.pick(undefined);
    // From the store: one just made isn't in this render's.
    openOn(getState().projects[id], runSettings);
  }

  /** Started: the project's next task opens on what was picked for this one. */
  function remember() {
    runOn.remember();
    if (!project) return;
    const used = pickedHere({ kind, kindPicked: byHand.kind, preset: !!chosenPreset, fresh: where === NEW_WORKTREE, wherePicked: byHand.where, fanning });
    rememberUsed(repoKey(project.repo_path), used, { kind: defaultKind(settings), fresh: settings.quick_prompt_new_worktree === true });
  }

  /** ⌘↵ or ⌃↵, wherever in the box the focus is. */
  function go() {
    if (canWait) wait();
    else void launch();
  }

  useTopEscape(() => !busy && dismiss());

  useTaskDrop(setTask);

  /** Closed unstarted: what was typed is kept for next time, unless it came from elsewhere. */
  function dismiss() {
    if (ownWords && task.trim()) flash("Kept what you typed: New task opens with it here next time", 3000);
    onClose();
  }

  /** The idea this starts ("" for Home's words), until something has: "Start another" is a task of its own. */
  const idea = useRef(initial?.ideaId);
  const firstStart = useRef(true);
  const tellSource = (as: string | null) => firstStart.current && onStarted?.(as);

  /** Started: forget the draft, and close, or clear for the next one. */
  function started() {
    draft.used(extras.another);
    idea.current = undefined;
    firstStart.current = false;
    if (!extras.another) return onClose();
    setTask("");
    // Back to the agent it was on before the offer, once: a later pick here stays.
    if (routedFrom.current && !byHand.kind) (setKind(routedFrom.current), setPreset(""), setPicked({}), (routedFrom.current = undefined));
    // The next one isn't about this one's issue, nor on its pull request.
    issue.unlink();
    from.field.pick("base");
    setBranch("");
    setBranchTouched(false);
    setExtras({ ...extras, name: "", note: "" });
    setBusy(false);
    setDoing("");
    flash("Started. New task is ready for the next one.", 2500);
    taskBox.current?.focus();
  }

  const chosenPreset = preset === "Gemini" && openingGemini ? gemini.agent ?? undefined : gemini.presets.find((p) => p.name === preset);
  const startKind = chosenPreset?.kind ?? kind;
  const modelHere = !chosenPreset || chosenPreset !== gemini.agent || gemini.models.some((m) => m.id === picked.model);
  const launchPick: Picked = picked.kind === startKind && modelHere ? picked : {};
  const fanning = where === FAN_OUT;
  const taken = useTaken(runProject, worktrees);
  const suggested = issue.linked ? issueBranch(issue.linked) : taskBranch(task, taken, fanning ? undefined : openedAt) || (fanning ? "attempt" : "");
  const effectiveBranch = branchTouched && branch.trim() ? branch : suggested;
  const from = useFrom({ project, card: (projectId && cards[projectId]) || null, settings, worktrees, fanning, linkedPr: issue.linked?.kind === "pr" ? issue.linked.number : null });
  const onPr = !!from.prHead && where === NEW_WORKTREE;
  const attempts = fanning ? attemptBranches(effectiveBranch.trim(), kinds, copies) : [];
  // No room on its machine: a plain task can wait in Dispatch's line instead,
  // and start when there is. Fan-outs, presets and moves only start now.
  const full = useWaitFor(runProject);
  // A care level belongs to the thread, which a queued task doesn't have yet,
  // so one set here starts now. So do a linked issue and a picked model.
  const canWait =
    !!full && !fanning && !preset && !moving && !care && !isPicked(launchPick) && !issue.linked && from.isDefault && !!task.trim() && !extras.name.trim() && !extras.note.trim() && !extras.skipSetup;
  // A thread already on the linked issue: open it rather than start a second.
  const already = threadOnIssue(state.agents, issue.linked?.url);
  const newTree = where === NEW_WORKTREE || fanning;

  const saveIdea = onSaveIdea && ((text: string, at: string | null) => (draft.used(), onSaveIdea(text, at)));

  function wait() {
    if (!projectId || !runProject || cantRun || busy || unpicked) return;
    setError(null);
    queueNewTask(
      { text: task, projectId: runProject, worktreeId: where === NEW_WORKTREE ? null : where, branch: effectiveBranch, kind, ideaId: idea.current, workspaceId: workspace },
      allCards(),
    );
    remember();
    tellSource("dispatch");
    kickBatches();
    flash(`Queued in ${project?.name}${full ? `: ${full}` : ""}. It's on the Dispatch board until it starts.`, 6000);
    started();
  }

  async function launch() {
    if (!projectId || busy) return;
    if (!fanning && preset && !chosenPreset) return setError("Pick an agent available on this machine.");
    if (unpicked) {
      setError("Pick the project this task belongs in.");
      return;
    }
    if (cantRun || !runProject) {
      setError(cantRun);
      return;
    }
    setBusy(true);
    setError(null);
    // Said with each step when there's more than one machine it could be.
    const on = choices.length > 1 ? ` on ${machineWords(state, runOn.machine)}` : "";
    setDoing(fanning ? `Making ${attempts.length} ${attempts.length === 1 ? "worktree" : "worktrees"}${on}…` : "");
    // Where a failed Start stopped, for the metrics (S79).
    let step = "form";
    // The new worktree's branch, when this Start is to make or reuse one.
    let tree: string | null = null;
    try {
      // Starting it anywhere means you want to see it there.
      setState({ selectedProject: projectId });
      if (fanning) {
        const base = effectiveBranch.trim();
        if (!task.trim()) throw new Error("Fanning out needs a task for every attempt to work on.");
        if (!attempts.length) throw new Error("Pick at least one agent.");
        if (attempts.length > MAX_ATTEMPTS) throw new Error(`${MAX_ATTEMPTS} attempts is the most at once.`);
        const start = from.plan(base);
        const { group, failed } = await fanOut({
          project: runProject,
          prompt: task,
          base,
          kinds,
          copies,
          baseBranch: start.via === "worktree" ? start.base : null,
          setup: !extras.skipSetup,
          settings: runSettings,
          gemini: gemini.agent && chosenPreset === gemini.agent && launchPick.model ? { ...gemini.agent, model: launchPick.model } : gemini.agent,
          issueUrl: issue.linked?.url ?? null,
        });
        step = "agent";
        if (failed.length && !group.worktrees.length) throw new Error(failed.join("; "));
        track("action", "task.start", { ok: true, kind: "fanout", c: group.worktrees.length });
        runOn.remember();
        if (failed.length) flash(`Started ${group.worktrees.length} of ${attempts.length}. ${failed.join("; ")}`);
        draft.used();
        if (!idea.current) tellSource(null); // Home's words have started.
        onClose();
        if (group.worktrees.length > 1) openCompare(group.id); else setState({ view: "sessions" });
        return;
      }
      let worktree = where; // A pull request's thread: nebula checks its branch out.
      const plan = where === NEW_WORKTREE ? from.plan(effectiveBranch.trim()) : null;
      if (plan?.via === "worktree") {
        const kept = madeTree.current;
        tree = plan.branch;
        if (kept && kept.project === runProject && kept.branch === plan.branch) worktree = kept.id;
        else {
          step = "worktree";
          setDoing(`Making the worktree ${plan.branch}${on}…`);
          worktree = await newWorktree(runProject, plan.branch, plan.base, { setup: !extras.skipSetup });
          madeTree.current = { project: runProject, branch: plan.branch, id: worktree };
          if (plan.onTopOf) recordStack(worktree, plan.onTopOf);
          track("action", "worktree.new", { ok: true });
        }
      }
      step = "agent";
      const into = plan ? ` in ${plan.via === "pr" ? plan.head : plan.branch}` : "";
      setDoing(`Starting ${chosenPreset?.name ?? KIND_LABEL[kind]}${into}${on}…`);

      // A task with a lead to ask is told to ask it before asking you.
      const prompt = task.trim() ? withAskLine(task, askLineNow(projectId)) : task;
      const agent = await createAgent({
        worktree,
        kind,
        settings: runSettings,
        prompt,
        preset: chosenPreset,
        launch: { model: launchPick.model, effort: launchPick.effort },
        origin: moving?.origin,
        issueUrl: issue.linked?.url ?? null,
        pr: plan?.via === "pr" ? { project: runProject, url: plan.url, head: plan.head } : undefined,
        // Default (unset) takes the project's care, else the app's: Careful asks for draft PRs.
        care: care ?? undefined,
        name: extras.name,
      });
      // It exists now: nothing that fails from here on is a reason to start it again.
      madeTree.current = null;
      step = "started";
      trackStart(agent, startKind);
      if (care && agent) await setThreadCare(agent, care);
      if (agent) remember();
      if (extras.note.trim()) {
        // A pull request's worktree is the one nebula put the thread in.
        const wt = await worktreeRow((agent && getState().agents[agent]?.worktree_id) || worktree);
        if (wt) await setBranchNote(wt.path, extras.note.trim());
      }
      tellSource(agent);
      // Where it went, when that's somewhere new: a worktree just made, or another machine.
      if (agent && !moving && !extras.another && (plan || runOn.machine)) flash(`Started${into}${on}`, 3000);
      if (moving) {
        if (keepOld) flash(`Started in ${project?.name}; ${moving.name} is still where it was.`);
        else
          await request("ArchiveAgent", { id: moving.agentId }).then(
            () => flash(`Moved to ${project?.name}: ${moving.name} is archived.`),
            (e) => flash(`Started in ${project?.name}, but couldn't archive ${moving.name}: ${e instanceof Error ? e.message : e}`),
          );
      }
      started();
    } catch (e) {
      if (step === "worktree") track("action", "worktree.new", { ok: false });
      track("action", "task.start", { ok: false, step, kind: fanning ? "fanout" : kind });
      const why = e instanceof Error ? e.message : String(e);
      const kept = step === "agent" && madeTree.current?.branch === tree ? madeTree.current : null;
      // Its name stays put, so Start again goes into the worktree that's there now.
      if (kept) (setBranch(kept.branch), setBranchTouched(true));
      setError(kept ? `${why} The worktree ${kept.branch} was made: Start again uses it.` : why);
      setBusy(false);
      setDoing("");
    }
  }

  // Nothing to start a task in: say so rather than leaving an invisible dialog open.
  useEffect(() => {
    if (project) return;
    flash("Add a project first (⌘O).");
    onClose();
  }, [project, onClose]);

  if (!project) return null;

  return (
    <Scrim returnFocus={!!initial?.ideaId} onMouseDown={(e) => e.target === e.currentTarget && !busy && dismiss()}>
      <form
        className="dialog launch-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="launch-title"
        aria-busy={busy}
        onKeyDown={(e) => {
          // Not a key pressed in a menu it opened, which React hands on to it.
          if (!e.currentTarget.contains(e.target as Node)) return;
          tabLoop(e);
          // From any field or button in it, not only the task box.
          if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.defaultPrevented) return;
          e.preventDefault();
          go();
        }}
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        {handoff && (
          <p className="dialog-note handoff-from">
            {handoff.from}
            {!handoff.projectId &&
              (handoff.named ? `. It named “${handoff.named}”, which isn't one project here: pick it.` : ". Pick the project.")}
          </p>
        )}
        <LaunchTitle pick={pickProject || !!handoff} workspace={workspace} machine={runOn.machine} project={project} projects={projects} busy={busy} onPick={changeProject} />

        {loaded && !runOn.machine && <AgentMissing kind={startKind} onUse={(k, s) => (setSettings(s), setPreset(""), setKind(k), setKinds([k]))} />}

        <textarea
          ref={taskBox}
          className="task-box"
          value={task}
          onChange={(e) => setTask(e.target.value)}
          onKeyDown={(e) => void issue.onKeyDown(e)}
          placeholder={
            chosenPreset?.skip_task
              ? `“${chosenPreset.name}” needs no task. Add one if you like.`
              : "What should the agent do?\n\nType # or paste a link to start from a GitHub issue or pull request. Drop or paste files to add them. Leave it empty to start the agent idle."
          }
          rows={6}
          readOnly={busy}
          aria-label="Task"
          data-drop-task
          aria-controls={issue.active ? "issue-results" : undefined}
        />
        <IssueResults picker={issue} />
        <IssueLinked picker={issue} />
        {already && <AlreadyOn agent={already} onOpen={onClose} />}
        <CaptureLinks task={task} busy={busy} onDispatch={onDispatch && ((text) => (draft.used(), onDispatch(text)))} onSaveIdea={pickedProject ? saveIdea : undefined} />

        <RunLine
          choices={choices}
          machine={runOn.machine}
          onMachine={runOn.pick}
          runProject={runProject}
          worktrees={worktrees}
          where={where}
          onWhere={(w) => {
            if (w === FAN_OUT && chosenPreset && chosenPreset === gemini.agent) setKinds(["custom"]);
            setWhere(w);
            setByHand((b) => ({ ...b, where: true }));
            // A checkout picked by hand keeps its machine, even if another comes online.
            runOn.pick(runOn.machine);
          }}
          enabled={enabled}
          kind={kind}
          kindPicked={byHand.kind}
          onKind={(k) => (setKind(k), setByHand((b) => ({ ...b, kind: true })))}
          onRoute={loaded && !seed && !moving && !picked.kind ? (k) => (k === "custom" ? setPreset("Gemini") : setKind(k), (routedFrom.current ??= kind), taskBox.current?.focus()) : undefined}
          gemini={gemini}
          preset={preset}
          onPreset={(name) => { if (name !== preset) setPicked({}); setPreset(name); }}
          settings={settings}
          onSettings={setSettings}
          care={care}
          onCare={setCare}
          inherited={inherited}
          busy={busy}
          model={
            chosenPreset && chosenPreset === gemini.agent ? <GeminiModel task={gemini} picked={launchPick.model} disabled={busy} onPick={(model) => setPicked({ kind: startKind, model })} /> : <StartModel
              kind={startKind}
              machine={runOn.machine}
              settings={runSettings}
              preset={chosenPreset}
              picked={launchPick}
              onPick={(p) => setPicked({ ...p, kind: startKind })}
              disabled={busy}
            />
          }
        />
        {choices.length > 1 && <RunOnOffline choices={choices} wanted={runOn.wanted} />}
        {runOn.chosen?.ready && !runProject && <NotSetUp key={runOn.machine ?? ""} machine={runOn.machine} project={project} />}

        {runProject && newTree && (
          <NewTree
            fanning={fanning}
            branch={onPr ? from.prHead! : branchTouched ? branch : suggested}
            suggested={suggested}
            fixed={onPr}
            onBranch={(b) => (setBranch(b), setBranchTouched(true))}
            from={from}
          />
        )}

        {runProject && fanning && (
          <FanOutFields
            enabled={gemini.agent ? [...enabled, "custom"] : enabled}
            kinds={kinds}
            setKinds={setKinds}
            copies={copies}
            setCopies={setCopies}
            attempts={attempts}
            max={MAX_ATTEMPTS}
          />
        )}

        <TaskMore extras={extras} onChange={setExtras} noteFor={newTree ? effectiveBranch.trim() || null : (worktrees.find((w) => w.id === where) ?? null)} setup={newTree && hasSetup(runProject ?? projectId!)} />

        {/* Keyed by project: "Not now" for one mustn't hide the offer for the next one picked. */}
        {choices.length > 1 && <PushHint key={project.id} project={project} projectIds={choices.map((c) => c.projectId)} />}

        {moving && (
          <label className="field-check" title={`Off: ${moving.name} is archived once this starts. Its conversation stays there either way.`}>
            <input type="checkbox" checked={keepOld} onChange={(e) => setKeepOld(e.target.checked)} />
            Keep {moving.name} too, instead of archiving it
          </label>
        )}

        {full && (
          <p className="dialog-note launch-cap" role="status">
            {sentence(full)}
            {canWait ? ", so this will wait in Dispatch's queue." : "; this starts now all the same."}
          </p>
        )}

        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}

        <LaunchFoot
          busy={busy}
          note={busy ? doing : unpicked ? "Pick the project this task belongs in." : ""}
          onCancel={dismiss}
          onSaveIdea={saveIdea && (() => saveIdea(task, pickedProject))}
          ideaFor={pickedProject}
          projectName={project.name}
          hasTask={!!task.trim()}
          onWait={canWait ? wait : undefined}
          onStart={() => void launch()}
          blocked={unpicked ? "Pick the project first" : (cantRun ?? (fanning && !attempts.length ? "Pick at least one agent" : fanning && attempts.length > MAX_ATTEMPTS ? `${MAX_ATTEMPTS} attempts is the most at once` : null))}
          fanning={fanning}
          attempts={attempts.length}
        />
      </form>
    </Scrim>
  );
}
