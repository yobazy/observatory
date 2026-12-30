// New task's machine (S44), picked in its run line (launch/RunLine.tsx):
// This Mac or another machine, with a machine that can't take a task now
// shown with its state and a Retry, a project a machine lacks shown as "Not
// set up on pc" with ways to set it up there, and, for a project on both, a
// one-time offer of push after turn.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/new-workspace/run-target/RunTargetRowActions.tsx
// (a host that can't run yet keeps its row, with Connect) and
// new-workspace/project-location/SetProjectLocationDialog.tsx (clone it, or
// point at a folder that's there), inline in the dialog rather than a second
// one over it. Add existing folder… goes straight to that machine's folders,
// as Orca's Browse folder goes straight to the picker.
import { useEffect, useMemo, useRef, useState } from "react";
import { flash, getState, listedProject, useAppState, type State } from "../nebula/store";
import { machineList } from "../nebula/machines";
import { IS_WEB } from "../web/platform";
import { savePrefs } from "../nebula/theme";
import { addProjectOn, homeFolderOn, invokeOn, retryHub } from "../nebula/hubs";
import { repoOn } from "../nebula/repoIds";
import { cancelClone, inspectOn, pickFolderOn, pollClone, startClone } from "../nebula/addProjectOps";
import { progressLine } from "../nebula/addSource";
import { unreachableText, type HubLink } from "../nebula/remote";
import { cardFor, draftCard, saveCard } from "../nebula/cards";
import {
  cloneFolder,
  cloneFrom,
  defaultMachine,
  folderName,
  originLabel,
  pushHintSeen,
  rememberMachine,
  runOnChoices,
  suggestPush,
  type RunOnChoice,
} from "../nebula/runOn";
import { explain, isTrouble, stateLabel, type Health } from "../nebula/machineHealth";
import { checkNow, useHealth } from "../web/machineWatch";
import { isPreview } from "../nebula/client";
import type { Project } from "../nebula/types";
import "./runOn.css";
import "./addProject.css";

/** New task's machine: opened from a checkout, that checkout's; with `made`, a
 *  project just made, that very one where it is, not another copy of it; else where
 *  the project ran last, or Settings' "New tasks run on" (runOn.ts). With it,
 *  the project there (the listed one or its twin) and its checkouts. */
export function useRunOn(state: State, project: Project | undefined, initialWorktree: string | null, made?: string, initialMachine?: string | null) {
  const [picked, pick] = useState<string | null | undefined>(
    initialWorktree && state.worktrees[initialWorktree] ? (state.machineOf[initialWorktree] ?? null) : initialMachine,
  );
  const machines = useMemo(() => (IS_WEB ? [] : machineList(state.prefs).map((p) => p.name)), [state.prefs]);
  const choices = useMemo(() => (project ? runOnChoices(state, project.id, machines) : []), [state, project, machines]);
  const fallback = project ? defaultMachine(state.prefs, project.repo_path, choices) : { machine: null, wanted: null };
  const own = made && project && state.projects[made] && listedProject(state, made) === listedProject(state, project.id) ? made : null;
  const machine = picked !== undefined ? picked : own ? (state.machineOf[own] ?? null) : fallback.machine;
  const chosen = choices.find((c) => c.machine === machine);
  const runProject = own && (state.machineOf[own] ?? null) === machine ? own : (chosen?.projectId ?? null);
  const worktrees = useMemo(
    () =>
      Object.values(state.worktrees)
        .filter((w) => w.project_id === runProject)
        .sort((a, b) => Number(b.is_main) - Number(a.is_main) || a.sort_order - b.sort_order || a.branch.localeCompare(b.branch)),
    [state.worktrees, runProject],
  );
  const cantRun = !runProject
    ? `${project?.name ?? "This project"} isn't set up on ${chosen?.label ?? "that machine"} yet.`
    : chosen && !chosen.ready
      ? `${chosen.label} can't be reached, so nothing can start there now.`
      : null;
  /** Remember where the project's task ran, for its next one. */
  const remember = () => {
    const next = project && machines.length ? rememberMachine(getState().prefs, project.repo_path, machine) : null;
    if (next) void savePrefs({ ...getState().prefs, ...next }).catch(() => {});
  };
  return { choices, machine, pick, wanted: fallback.wanted, chosen, runProject, worktrees, cantRun, remember };
}

/** Another machine's nebula settings, for the agents that are on there
 *  (harnesses.ts `settingsThere`); null for this one, and until they're read. */
export function useSettingsOn(machine: string | null): Record<string, unknown> | null {
  const [read, setRead] = useState<{ machine: string; settings: Record<string, unknown> } | null>(null);
  const up = useAppState().hubs[machine ?? ""]?.state === "connected";
  useEffect(() => {
    if (!machine || !up) return;
    let on = true;
    invokeOn<Record<string, unknown>>(machine, "read_settings")
      .then((settings) => on && setRead({ machine, settings }))
      // Out of reach, or an older serve: this machine's agents are offered.
      .catch(() => {});
    return () => void (on = false);
  }, [machine, up]);
  return read && read.machine === machine ? read.settings : null;
}

/** A machine that can't take a task now: a word for its button, and the
 *  sentence for the line under the picker. */
function offlineText(name: string, link: HubLink | undefined, h: Health | undefined): { word: string; line: string } {
  if (h && isTrouble(h.state)) return { word: stateLabel(h.state), line: explain(name, h) };
  if (!link || link.state === "connecting") return { word: "connecting", line: `Connecting to ${name}…` };
  return { word: "unreachable", line: `${unreachableText(name, link).replace(`${name} unreachable`, `${name} has been unreachable`)}.` };
}

/** The word after a machine's name where it's picked: its state when it
 *  can't take a task, "not set up" when the project isn't there, else none. */
export function useMachineWord(): (c: RunOnChoice) => string | null {
  const { hubs } = useAppState();
  const health = useHealth();
  return (c) => {
    const link = c.machine ? hubs[c.machine] : undefined;
    if (!c.ready && c.machine) return offlineText(c.machine, link, link && health[link.url]).word;
    return c.ready && !c.projectId ? "not set up" : null;
  };
}

/** Ask an unreachable machine again. */
export function retryMachine(name: string) {
  const link = getState().hubs[name];
  retryHub(name);
  if (link) void checkNow(link.url, true);
}

/** A line for each machine that can't take a task now, with a Retry. */
export function RunOnOffline({ choices, wanted }: { choices: RunOnChoice[]; wanted: string | null }) {
  const { hubs } = useAppState();
  const health = useHealth();
  return (
    <>
      {choices
        .filter((c) => !c.ready && c.machine)
        .map((c) => {
          const name = c.machine!;
          const link = hubs[name];
          const busy = link?.state === "connecting";
          return (
            <p key={name} className="dialog-note run-on-line" role="status">
              <span>
                {offlineText(name, link, link && health[link.url]).line}
                {wanted === name ? ` This project's tasks usually run there.` : ""}
              </span>
              <button type="button" className="hub-retry" disabled={busy} onClick={() => retryMachine(name)} aria-label={`Retry ${name}`}>
                {busy ? "Trying…" : "Retry"}
              </button>
            </p>
          );
        })}
    </>
  );
}

/** Whether the folder on `machine` is a clone of the project's GitHub repo. */
async function sameGitHubRepo(machine: string | null, folder: string, project: Project): Promise<boolean> {
  const here = getState().machineOf[project.id] ?? null;
  const [a, b] = await Promise.all([repoOn(machine, folder), repoOn(here, project.repo_path)].map((p) => p.catch(() => null)));
  return !!a && a.toLowerCase() === b?.toLowerCase();
}

/** "Not set up on pc": clone it there, or add a folder that's there. The
 *  clone is Observatory's own (project_add/clone.rs), on that machine, from
 *  the address the project's checkout was cloned from. */
export function NotSetUp({ machine, project }: { machine: string | null; project: Project }) {
  const where = machine ?? "This Mac";
  const here = getState().machineOf[project.id] ?? null;
  const there = here ?? "This Mac";
  const name = folderName(project.repo_path);
  const [open, setOpen] = useState<"clone" | "folder" | null>(null);
  const [path, setPath] = useState("");
  // What to clone from: undefined while asking, null when there's nothing,
  // false when the machine with the project couldn't be asked.
  const [source, setSource] = useState<string | null | false | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ phase: string | null; percent: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const browsing = useRef(false);
  const job = useRef<string | null>(null);

  // A clone still going stops when the dialog goes.
  useEffect(() => () => void (job.current && cancelClone(machine, job.current).catch(() => {})), [machine]);

  async function cloneDest() {
    const theirs = Object.values(getState().projects)
      .filter((p) => (getState().machineOf[p.id] ?? null) === machine)
      .map((p) => p.repo_path);
    return cloneFolder(theirs, await homeFolderOn(machine), name);
  }

  // Where a clone would go, and where it comes from, once either is opened.
  useEffect(() => {
    if (!open) return;
    let live = true;
    void cloneDest().then((dest) => live && dest && setPath((p) => p || dest));
    if (open === "clone" && source === undefined) {
      const ask =
        isPreview() && !here ? Promise.resolve(`git@github.com:acme/${name}.git`) : invokeOn<string | null>(here, "git_origin", { path: project.repo_path });
      void ask.then((o) => live && setSource(cloneFrom(o))).catch(() => live && setSource(false));
    }
    return () => {
      live = false;
    };
  }, [open, machine, project.repo_path]);

  async function add(folder = path.trim()) {
    if (!folder.startsWith("/")) return setError(`Write the folder's full path on ${where}, starting with /.`);
    setBusy(true);
    setError(null);
    try {
      const f = await inspectOn(machine, folder).catch(() => null);
      if (f && !f.exists) return setError(`There's no folder at ${folder} on ${where}.`);
      if (f && !f.inGitRepo) return setError(`${folder} on ${where} isn't a git checkout.`);
      await addProjectOn(machine, folder);
      // Copies are matched by their folder's name, else their GitHub repo
      // (remote.ts `twins`).
      if (folderName(folder).toLowerCase() !== name.toLowerCase() && !(await sameGitHubRepo(machine, folder, project)))
        setError(`Added on ${where}, but as its own project: its folder isn't called ${name} and it isn't a clone of the same GitHub repo.`);
      else flash(`${project.name} is set up on ${where} now.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  /** Clone it into the folder written, on `machine`, then add that. */
  async function clone() {
    const dest = path.trim().replace(/\/+$/, "");
    if (!source || busy) return;
    if (!dest.startsWith("/")) return setError(`Write the folder's full path on ${where}, starting with /.`);
    const parent = dest.replace(/\/[^/]*$/, "") || "/";
    setBusy(true);
    setError(null);
    setProgress({ phase: null, percent: null });
    try {
      const id = await startClone(machine, source, parent, folderName(dest));
      job.current = id;
      for (;;) {
        await new Promise((r) => setTimeout(r, 300));
        const s = await pollClone(machine, id);
        if (!s.done) {
          setProgress({ phase: s.phase, percent: s.percent });
          continue;
        }
        job.current = null;
        if (s.error || !s.path) throw new Error(s.error ?? "The clone didn't say where it went.");
        setProgress(null);
        setBusy(false);
        return void (await add(s.path));
      }
    } catch (e) {
      job.current = null;
      setProgress(null);
      setBusy(false);
      const why = e instanceof Error ? e.message : String(e);
      if (why !== "Clone cancelled.")
        setError(/already exists/.test(why) ? `${why} If it's a copy of ${name}, use Add existing folder… instead.` : why);
    }
  }

  /** Pick it from that machine's folders, rather than typing its path. An
   *  existing folder is added as it's picked; for a clone, the folder picked
   *  is where its own folder goes. */
  async function browse(mode = open) {
    // Finding where to start asks that machine: a second click meanwhile
    // would open a second picker.
    if (browsing.current) return;
    browsing.current = true;
    // Where a clone would go, when no path's there yet: beside its other projects.
    const from = path.trim() || (await cloneDest().catch(() => null)) || "";
    const start = from.startsWith("/") ? from.replace(/\/[^/]*\/*$/, "") : "";
    const adds = mode === "folder";
    const title = adds ? `Where ${name} is on ${where}` : `Where to clone ${name} on ${where}`;
    try {
      const picked = await pickFolderOn(machine, start || undefined, title, {
        checkoutsLead: adds,
        ...(adds && { action: (n: string) => `Add ${n} on ${where}` }),
      });
      if (!picked) return;
      setPath(adds || folderName(picked) === name ? picked : `${picked.replace(/\/+$/, "")}/${name}`);
      setError(null);
      if (adds) await add(picked);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      browsing.current = false;
    }
  }

  const cloning = open === "clone";
  const canClone = cloning && !!source;
  return (
    <div className="run-on-setup" role="group" aria-label={`Not set up on ${where}`}>
      <p className="run-on-setup-head">
        <strong>Not set up on {where}</strong>
        <span>
          <button type="button" className={`btn btn-sm${cloning ? " is-on" : ""}`} onClick={() => setOpen("clone")} disabled={busy}>
            Clone on {where}
          </button>
          <button
            type="button"
            className={`btn btn-sm${open === "folder" ? " is-on" : ""}`}
            disabled={busy}
            onClick={() => {
              setOpen("folder");
              setError(null);
              void browse("folder");
            }}
          >
            Add existing folder…
          </button>
        </span>
      </p>
      {cloning && (
        <p className="dialog-note">
          {source === undefined ? (
            `Looking up where ${name} comes from…`
          ) : source ? (
            <>
              Clones <code>{originLabel(source)}</code> into this folder on {where}, then adds it:
            </>
          ) : source === null ? (
            `${name} on ${there} has no remote to clone it from. Push it to GitHub from ${there} first, or use Add existing folder… for a copy ${where} already has.`
          ) : (
            `Couldn't ask ${there} where ${name} comes from. Try again once it's connected, or use Add existing folder….`
          )}
        </p>
      )}
      {(open === "folder" || canClone) && (
        <div className="run-on-folder">
          <input
            value={path}
            disabled={busy}
            onChange={(e) => {
              setPath(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              e.stopPropagation();
              void (cloning ? clone() : add());
            }}
            placeholder={`The folder on ${where}, such as /home/you/code/${name}`}
            aria-label={cloning ? `Clone into this folder on ${where}` : `Folder on ${where}`}
            spellCheck={false}
          />
          <button type="button" className="btn btn-sm" onClick={() => void browse()} disabled={busy}>
            Browse…
          </button>
          {cloning ? (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void clone()} disabled={busy || !path.trim()}>
              {progress ? "Cloning…" : busy ? "Adding…" : "Clone"}
            </button>
          ) : (
            <button type="button" className="btn btn-sm" onClick={() => void add()} disabled={busy || !path.trim()}>
              {busy ? "Adding…" : `Add on ${where}`}
            </button>
          )}
        </div>
      )}
      {progress && (
        <div className="add-progress" role="status">
          <span className="add-progress-line">{progressLine(progress.phase, progress.percent)}</span>
          <span className="add-bar">
            <span className={`add-bar-fill${progress.percent == null ? " is-waiting" : ""}`} style={{ width: `${progress.percent ?? 100}%` }} />
          </span>
        </div>
      )}
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** The project is on more than one machine: offer push after turn, once,
 *  so each machine's commits reach the other. */
export function PushHint({ project, projectIds }: { project: Project; projectIds: (string | null)[] }) {
  const { prefs } = useAppState();
  const [shown, setShown] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const offer = suggestPush(
    Object.fromEntries(projectIds.filter((id): id is string => !!id).map((id) => [id, cardFor(id) ?? undefined])),
    projectIds,
    prefs,
    project.repo_path,
  );
  // Noted as offered the moment it shows; it stays for this dialog.
  useEffect(() => {
    if (!offer) return;
    setShown(project.repo_path);
    const seen = pushHintSeen(prefs, project.repo_path);
    if (seen) void savePrefs({ ...getState().prefs, ...seen }).catch(() => {});
  }, [offer, prefs, project.repo_path]);

  if (done || shown !== project.repo_path) return null;
  return (
    <p className="dialog-note run-on-push" role="status">
      <span>
        {project.name} is on more than one machine. Turn on push after turn, so each one's commits reach the others?
      </span>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          for (const id of projectIds) {
            if (!id) continue;
            const card = cardFor(id) ?? draftCard({ files: [], isGitRepo: true });
            if (!card.pushAfterTurn) saveCard(id, { ...card, pushAfterTurn: true });
          }
          flash(`Push after turn is on for ${project.name}. Its card has the switch.`);
          setDone(true);
        }}
      >
        Turn on
      </button>
      <button type="button" className="link-btn" onClick={() => setDone(true)}>
        Not now
      </button>
    </p>
  );
}
