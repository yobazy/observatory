import { useEffect, useMemo, useRef, useState } from "react";
import { readPresets, readSettings, request } from "../nebula/client";
import { createAgent, defaultKind, enabledKinds } from "../nebula/actions";
import { flash, getState, listedProject, setState, sortedProjects, useAppState } from "../nebula/store";
import { attemptBranches, fanOut, openCompare } from "../nebula/fanout";
import { suggestBranch } from "../nebula/branches";
import { capNote, globalCap, queueNewTask, useBatches, workingNow } from "../nebula/batch";
import { withAskLine } from "../nebula/leadAsk";
import { newWorktree, worktreeRow } from "../nebula/worktrees";
import { track, trackStart, useMetricsScreen } from "../nebula/metricsDesktop";
import { askLineNow } from "../nebula/leadRunner";
import { kickBatches } from "../nebula/batchRunner";
import { allCards } from "../nebula/cards";
import { CARE_LEVELS, careDefaultLabel, careOf, type CareLevel } from "../nebula/care";
import { useCards } from "../nebula/cards";
import { newThreadCare } from "../nebula/threadCare";
import { setThreadCare } from "../nebula/organize";
import type { AgentKind, AgentPreset } from "../nebula/types";
import type { Origin } from "../nebula/lineage";
import { Scrim } from "./Scrim";
import { IssueLinked, IssueResults, useIssuePicker } from "./IssueResults";
import { issueBranch, issuePrompt } from "../nebula/issues";
import { NotSetUp, PushHint, RunOnField, useRunOn } from "./RunOnField";
import { FromField, useFrom } from "./StartFrom";
import { recordStack } from "../nebula/stacks";
import { FanOutFields } from "./FanOutFields";
import { StartModel } from "./StartModel";
import { isPicked, type Picked } from "../nebula/startModel";
import { AgentField } from "./AgentField";
import { AlreadyOn, CaptureLinks, NO_EXTRAS, TaskMore, type Extras } from "./TaskMore";
import { draftFor, threadOnIssue, withDropped } from "../nebula/taskExtras";
import { useTaskDraft } from "./useTaskDraft";
import { useTopEscape } from "./useTopEscape";
import { TASK_DROP } from "../nebula/dropfiles";
import { hasSetup } from "../nebula/workspaceHooks";
import { setBranchNote } from "../nebula/organize";

const NEW_WORKTREE = "__new__";
/** Several new worktrees at once, one attempt each (fanout.ts). */
const FAN_OUT = "__fanout__";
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
  moving,
  handoff,
}: {
  initialWorktree: string | null;
  /** A task another project's agent handed over by link (handoff.ts). */
  handoff?: { projectId: string | null; named: string | null; prompt: string; from: string } | null;
  /** Let the project be picked here, as quick capture does from anywhere. */
  pickProject?: boolean;
  /** Duplicate's starting point: the task and harness to begin from. */
  seed?: { task: string; kind: AgentKind } | null;
  onClose: () => void;
  /** Offer Dispatch instead, as quick capture does: what's typed so far goes with it. */
  onDispatch?: (text: string) => void;
  /** Offer to keep it as an idea instead of starting it (quick capture):
   *  the project picked here, or null when none was. */
  onSaveIdea?: (text: string, projectId: string | null) => void;
  /** The task to start with, in this project: an idea being started. */
  initial?: { task: string; projectId: string | null } | null;
  /** Once the agent exists: its id. */
  onStarted?: (agentId: string | null) => void;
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
    [pickedProject, openedIn && listedProject(state, openedIn), openedOn, state.selectedProject].find((id) => id && state.projects[id]) ??
    projects[0]?.id ??
    null;
  const project = projectId ? state.projects[projectId] : undefined;
  // What Default gives a thread started here: the project's care, else the app's.
  const cards = useCards();
  const inherited = newThreadCare(state, projectId, cards);

  // Which machine it runs on, and the project and checkouts there (S44).
  const runOn = useRunOn(state, project, initialWorktree);
  const { choices, runProject, worktrees, cantRun } = runOn;

  const [settings, setSettings] = useState<Settings>({});
  const [presets, setPresets] = useState<AgentPreset[]>([]);
  const [whereRaw, setWhere] = useState(initialWorktree ?? "");
  // A checkout on the machine picked; another machine's falls back to its first.
  const where =
    whereRaw === NEW_WORKTREE || whereRaw === FAN_OUT || worktrees.some((w) => w.id === whereRaw)
      ? whereRaw
      : (worktrees[0]?.id ?? NEW_WORKTREE);
  const [branch, setBranch] = useState("");
  const [branchTouched, setBranchTouched] = useState(false);
  const [kind, setKind] = useState<AgentKind>(seed?.kind ?? "claude");
  const [kinds, setKinds] = useState<AgentKind[]>([]);
  const [copies, setCopies] = useState(1);
  const [preset, setPreset] = useState<string>("");
  // Typed here before and closed unstarted: it's kept for this project.
  const [task, setTask] = useState(seed?.task ?? handoff?.prompt ?? initial?.task ?? (projectId && !moving ? draftFor(projectId) : ""));
  const ownWords = !seed && !handoff && !initial && !moving;
  const draft = useTaskDraft(ownWords, projectId, task);
  // Name, note, skip setup, start another (TaskMore.tsx).
  const [extras, setExtras] = useState<Extras>(NO_EXTRAS);
  const [busy, setBusy] = useState(false);
  const [keepOld, setKeepOld] = useState(false);
  // A moved thread keeps its care level.
  const [care, setCare] = useState<CareLevel | null>(() => (moving ? (careOf(state.prefs, moving.agentId) ?? null) : null));
  // This thread's own model and effort (S139), for the kind it was picked for.
  const [picked, setPicked] = useState<Picked & { kind?: AgentKind }>({});
  const [error, setError] = useState<string | null>(null);
  const taskBox = useRef<HTMLTextAreaElement>(null);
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
        if (!seed) setKind(defaultKind(s));
        setKinds([seed?.kind ?? defaultKind(s)]);
        if (s.quick_prompt_new_worktree === true && !initialWorktree) setWhere(NEW_WORKTREE);
      })
      .catch(() => setKinds([seed?.kind ?? "claude"]));
    void readPresets()
      .then(setPresets)
      .catch(() => {});
    taskBox.current?.focus();
  }, [initialWorktree]);

  useTopEscape(() => !busy && dismiss());

  // Files dropped on the task box: their paths go in it (dropfiles.ts).
  useEffect(() => {
    const onDrop = (e: Event) => setTask((t) => withDropped(t, (e as CustomEvent<string[]>).detail));
    window.addEventListener(TASK_DROP, onDrop);
    return () => window.removeEventListener(TASK_DROP, onDrop);
  }, []);

  /** Closed unstarted: what was typed is kept for next time, unless it came from elsewhere. */
  function dismiss() {
    if (ownWords && task.trim()) flash("Kept what you typed: New task opens with it here next time", 3000);
    onClose();
  }

  /** Started: forget the draft, and close, or clear for the next one. */
  function started() {
    draft.used(extras.another);
    if (!extras.another) return onClose();
    setTask("");
    // The next one isn't about this one's issue, nor on its pull request.
    issue.unlink();
    from.field.pick("base");
    setBranch("");
    setBranchTouched(false);
    setExtras({ ...extras, name: "", note: "" });
    setBusy(false);
    flash("Started. New task is ready for the next one.", 2500);
    taskBox.current?.focus();
  }

  const enabled = enabledKinds(settings);
  const chosenPreset = presets.find((p) => p.name === preset);
  const startKind = chosenPreset?.kind ?? kind;
  const launchPick: Picked = picked.kind === startKind ? picked : {};
  const effectiveBranch = branchTouched ? branch : issue.linked ? issueBranch(issue.linked) : suggestBranch(task);
  const fanning = where === FAN_OUT;
  // Where the new branch starts (S89): the project's base unless picked.
  const from = useFrom({ project, card: (projectId && cards[projectId]) || null, settings, worktrees, fanning, linkedPr: issue.linked?.kind === "pr" ? issue.linked.number : null });
  const onPr = !!from.prHead && where === NEW_WORKTREE;
  const attempts = fanning ? attemptBranches(effectiveBranch.trim() || "attempt", kinds, copies) : [];
  // Every slot taken: a plain task can wait in Dispatch's line instead, and
  // start when one frees. Fan-outs, presets and moves only start now.
  const batches = useBatches();
  const working = workingNow(batches.flatMap((b) => b.tasks), state.agents);
  const full = capNote(working, globalCap(state.prefs.dispatchCap));
  // A care level belongs to the thread, which a queued task doesn't have yet,
  // so one set here starts now. So do a linked issue and a picked model.
  const canWait =
    !!full && !fanning && !chosenPreset && !moving && !care && !isPicked(launchPick) && !issue.linked && from.isDefault && !!task.trim() && !extras.name.trim() && !extras.note.trim() && !extras.skipSetup;
  // A thread already on the linked issue: open it rather than start a second.
  const already = threadOnIssue(state.agents, issue.linked?.url);
  const newTree = where === NEW_WORKTREE || fanning;

  const saveIdea = onSaveIdea && ((text: string, at: string | null) => (draft.used(), onSaveIdea(text, at)));

  function wait() {
    if (!projectId || !runProject || cantRun || busy || unpicked) return;
    if (where === NEW_WORKTREE && !effectiveBranch.trim()) {
      setError("Name the new branch, or pick an existing one.");
      return;
    }
    queueNewTask(
      { text: task, projectId: runProject, worktreeId: where === NEW_WORKTREE ? null : where, branch: effectiveBranch, kind },
      allCards(),
    );
    runOn.remember();
    onStarted?.("dispatch");
    kickBatches();
    flash(`Queued in ${project?.name}: it starts when a slot frees. It's on the Dispatch board meanwhile.`, 5000);
    started();
  }

  async function launch() {
    if (!projectId || busy) return;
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
    // Where a failed Start stopped, for the metrics (S79).
    let step = "form";
    try {
      // Starting it anywhere means you want to see it there.
      setState({ selectedProject: projectId });
      if (fanning) {
        const base = effectiveBranch.trim();
        if (!base) throw new Error("Name the branch the attempts start from.");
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
          settings,
          issueUrl: issue.linked?.url ?? null,
        });
        step = "agent";
        if (failed.length && !group.worktrees.length) throw new Error(failed.join("; "));
        track("action", "task.start", { ok: true, kind: "fanout", c: group.worktrees.length });
        runOn.remember();
        if (failed.length) flash(`Started ${group.worktrees.length} of ${attempts.length}. ${failed.join("; ")}`);
        draft.used();
        onClose();
        if (group.worktrees.length > 1) openCompare(group.id);
        return;
      }
      let worktree = where; // A pull request's thread: nebula checks its branch out.
      const plan = where === NEW_WORKTREE ? from.plan(effectiveBranch.trim()) : null;
      if (plan?.via === "worktree") {
        if (!plan.branch) throw new Error("Name the new branch, or pick an existing one.");
        step = "worktree";
        worktree = await newWorktree(runProject, plan.branch, plan.base, { setup: !extras.skipSetup });
        if (plan.onTopOf) recordStack(worktree, plan.onTopOf);
        track("action", "worktree.new", { ok: true });
      }
      step = "agent";

      // A task with a lead to ask is told to ask it before asking you.
      const prompt = task.trim() ? withAskLine(task, askLineNow(projectId)) : task;
      const agent = await createAgent({
        worktree,
        kind,
        settings,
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
      trackStart(agent, kind);
      if (care && agent) await setThreadCare(agent, care);
      if (agent) runOn.remember();
      if (extras.note.trim()) {
        // A pull request's worktree is the one nebula put the thread in.
        const wt = await worktreeRow((agent && getState().agents[agent]?.worktree_id) || worktree);
        if (wt) await setBranchNote(wt.path, extras.note.trim());
      }
      onStarted?.(agent);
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
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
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
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && !busy && dismiss()}>
      <form
        className="dialog launch-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="launch-title"
        onSubmit={(e) => {
          e.preventDefault();
          if (canWait) wait();
          else void launch();
        }}
      >
        {handoff && (
          <p className="dialog-note handoff-from">
            {handoff.from}
            {!handoff.projectId &&
              (handoff.named ? `. It named “${handoff.named}”, which isn't one project here: pick it.` : ". Pick the project.")}
          </p>
        )}
        {(pickProject || handoff) && projects.length > 1 ? (
          <h2 id="launch-title" className="launch-title-pick">
            New task in{" "}
            <select
              value={project.id}
              onChange={(e) => {
                setPickedProject(e.target.value);
                runOn.pick(undefined);
                setWhere("");
              }}
              aria-label="Project"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </h2>
        ) : (
          <h2 id="launch-title">New task in {project.name}</h2>
        )}

        <textarea
          ref={taskBox}
          className="task-box"
          value={task}
          onChange={(e) => setTask(e.target.value)}
          onKeyDown={(e) => {
            if (issue.onKeyDown(e)) return;
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              if (canWait) wait();
              else void launch();
            }
          }}
          placeholder={
            chosenPreset?.skip_task
              ? `“${chosenPreset.name}” needs no task. Add one if you like.`
              : "What should the agent do? Paste an issue link or type # to start from GitHub. Leave empty to start it idle."
          }
          rows={5}
          aria-label="Task"
          data-drop-task
          aria-controls={issue.active ? "issue-results" : undefined}
        />
        <IssueResults picker={issue} />
        <IssueLinked picker={issue} />
        {already && <AlreadyOn agent={already} onOpen={onClose} />}
        <CaptureLinks task={task} busy={busy} onDispatch={onDispatch && ((text) => (draft.used(), onDispatch(text)))} onSaveIdea={pickedProject ? saveIdea : undefined} />

        {choices.length > 1 && (
          <RunOnField choices={choices} machine={runOn.machine} onPick={runOn.pick} wanted={runOn.wanted} />
        )}
        {runOn.chosen?.ready && !runProject && <NotSetUp key={runOn.machine ?? ""} machine={runOn.machine} project={project} />}
        {/* Keyed by project: "Not now" for one mustn't hide the offer for the next one picked. */}
        {choices.length > 1 && <PushHint key={project.id} project={project} projectIds={choices.map((c) => c.projectId)} />}

        {runProject && (
          <div className="field">
            <label htmlFor="launch-where">{choices.length > 1 ? "Worktree" : "Run on"}</label>
            <select
              id="launch-where"
              value={where}
              onChange={(e) => {
                setWhere(e.target.value);
                // A checkout picked by hand keeps its machine, even if another comes online.
                runOn.pick(runOn.machine);
              }}
            >
              {worktrees.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.branch}
                  {w.is_main ? " (main checkout)" : ""}
                </option>
              ))}
              <option value={NEW_WORKTREE}>A new worktree…</option>
              <option value={FAN_OUT}>Several new worktrees, to compare…</option>
            </select>
          </div>
        )}

        {runProject && (where === NEW_WORKTREE || fanning) && (
          <div className="field">
            <label htmlFor="launch-branch">Branch</label>
            <input
              id="launch-branch"
              value={onPr ? from.prHead! : effectiveBranch}
              readOnly={onPr}
              onChange={(e) => {
                setBranch(e.target.value);
                setBranchTouched(true);
              }}
              placeholder="fix-login-redirect"
              spellCheck={false}
            />
          </div>
        )}

        {runProject && (where === NEW_WORKTREE || fanning) && <FromField from={from} />}

        {runProject && fanning && (
          <FanOutFields
            enabled={enabled}
            kinds={kinds}
            setKinds={setKinds}
            copies={copies}
            setCopies={setCopies}
            attempts={attempts}
            max={MAX_ATTEMPTS}
          />
        )}

        {!fanning && presets.length > 0 && (
          <div className="field">
            <label htmlFor="launch-preset">Preset</label>
            <select id="launch-preset" value={preset} onChange={(e) => setPreset(e.target.value)}>
              <option value="">None</option>
              {presets.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {!fanning && !chosenPreset && enabled.length > 1 && (
          <AgentField enabled={enabled} kind={kind} setKind={setKind} settings={settings} onSettings={setSettings} />
        )}

        {!fanning && (
          <div className="field">
            <span className="field-label" id="launch-care">
              Care
            </span>
            <div className="segmented" role="radiogroup" aria-labelledby="launch-care">
              {CARE_LEVELS.map((c) => (
                <button
                  type="button"
                  key={c.label}
                  role="radio"
                  aria-checked={care === c.id}
                  className={care === c.id ? "is-on" : ""}
                  onClick={() => setCare(c.id)}
                  title={c.id ? c.note : `${careDefaultLabel(inherited.level)}, from ${inherited.from === "project" ? "the project" : "Settings"}. ${c.note}`}
                >
                  {c.id ? c.label : `Default (${careDefaultLabel(inherited.level)})`}
                </button>
              ))}
            </div>
          </div>
        )}

        <TaskMore extras={extras} onChange={setExtras} noteFor={newTree ? effectiveBranch.trim() || null : (worktrees.find((w) => w.id === where)?.branch ?? null)} setup={newTree && hasSetup(runProject ?? projectId!)} />

        {moving && (
          <label className="field-check" title={`Off: ${moving.name} is archived once this starts. Its conversation stays there either way.`}>
            <input type="checkbox" checked={keepOld} onChange={(e) => setKeepOld(e.target.checked)} />
            Keep {moving.name} too, instead of archiving it
          </label>
        )}

        {full && (
          <p className="dialog-note launch-cap" role="status">
            {canWait ? full : `${working} running, past the cap; this starts now.`}
          </p>
        )}

        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}

        <footer className="dialog-foot">
          <span className="hint">
            <kbd>⌘</kbd>
            <kbd>↵</kbd> {canWait ? "to wait" : "to start"}
          </span>
          {!fanning && (
            <StartModel
              kind={startKind}
              settings={settings}
              preset={chosenPreset}
              picked={launchPick}
              onPick={(p) => setPicked({ ...p, kind: startKind })}
              disabled={busy}
            />
          )}
          <button type="button" className="btn" onClick={dismiss} disabled={busy}>
            Cancel
          </button>
          {/* Where the idea goes is said on the button: the project above is
              where a task would start, and an idea only goes there if you
              picked it. */}
          {onSaveIdea && (
            <button
              type="button"
              className="btn btn-idea"
              onClick={() => saveIdea!(task, pickedProject)}
              disabled={busy || !task.trim()}
              title={
                pickedProject
                  ? `Keep it in Ideas, under ${project.name}, to start later`
                  : "Keep it in Ideas, in Unsorted until you know where it goes. Pick a project above to file it there."
              }
            >
              {pickedProject ? `Save as idea for ${project.name}` : "Save as idea (Unsorted)"}
            </button>
          )}
          {canWait && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={wait}
              disabled={busy || unpicked || !!cantRun}
              title="Wait in Dispatch's queue and start when a running session finishes (⌘↵)"
            >
              Wait for a slot
            </button>
          )}
          <button
            type={canWait ? "button" : "submit"}
            className={canWait ? "btn" : "btn btn-primary"}
            onClick={canWait ? () => void launch() : undefined}
            disabled={busy || unpicked || !!cantRun || (fanning && (!attempts.length || attempts.length > MAX_ATTEMPTS))}
            title={unpicked ? "Pick the project first" : (cantRun ?? (canWait ? "Start it now, past the cap" : undefined))}
          >
            {busy ? "Starting…" : fanning ? `Start ${attempts.length} attempts` : canWait ? "Start anyway" : "Start task"}
          </button>
        </footer>
      </form>
    </Scrim>
  );
}
