// New task's Run on picker (S44): This Mac or another machine, with a machine
// that can't take a task now shown greyed with its state and a Retry, a
// project a machine lacks shown as "Not set up on pc" with ways to set it up
// there, and, for a project on both, a one-time offer of push after turn.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/new-workspace/run-target/RunTargetRowActions.tsx
// (a host that can't run yet keeps its row, with Connect) and
// new-workspace/project-location/SetProjectLocationDialog.tsx (clone it, or
// point at a folder that's there), inline in the dialog rather than a second
// one over it. Add existing folder… goes straight to that machine's folders,
// as Orca's Browse folder goes straight to the picker.
import { writeClipboard } from "../nebula/clipboard";
import { useEffect, useMemo, useRef, useState } from "react";
import { flash, getState, useAppState, type State } from "../nebula/store";
import { machineList } from "../nebula/machines";
import { IS_WEB } from "../web/platform";
import { savePrefs } from "../nebula/theme";
import { addProjectOn, homeFolderOn, retryHub } from "../nebula/hubs";
import { repoOn } from "../nebula/repoIds";
import { pickFolderOn } from "../nebula/addProjectOps";
import { unreachableText, type HubLink } from "../nebula/remote";
import { cardFor, draftCard, saveCard } from "../nebula/cards";
import {
  cloneCommand,
  cloneFolder,
  defaultMachine,
  folderName,
  pushHintSeen,
  rememberMachine,
  runOnChoices,
  suggestPush,
  type RunOnChoice,
} from "../nebula/runOn";
import { explain, isTrouble, stateLabel, type Health } from "../nebula/machineHealth";
import { checkNow, useHealth } from "../web/machineWatch";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../nebula/client";
import type { Project } from "../nebula/types";
import "./runOn.css";

/** New task's machine: opened from a checkout, that checkout's; else where
 *  the project ran last, or Settings' "New tasks run on" (runOn.ts). With it,
 *  the project there (the listed one or its twin) and its checkouts. */
export function useRunOn(state: State, project: Project | undefined, initialWorktree: string | null) {
  const [picked, pick] = useState<string | null | undefined>(
    initialWorktree && state.worktrees[initialWorktree] ? (state.machineOf[initialWorktree] ?? null) : undefined,
  );
  const machines = useMemo(() => (IS_WEB ? [] : machineList(state.prefs).map((p) => p.name)), [state.prefs]);
  const choices = useMemo(() => (project ? runOnChoices(state, project.id, machines) : []), [state, project, machines]);
  const fallback = project ? defaultMachine(state.prefs, project.repo_path, choices) : { machine: null, wanted: null };
  const machine = picked !== undefined ? picked : fallback.machine;
  const chosen = choices.find((c) => c.machine === machine);
  const runProject = chosen?.projectId ?? null;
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

/** A machine that can't take a task now: a word for its button, and the
 *  sentence for the line under the picker. */
function offlineText(name: string, link: HubLink | undefined, h: Health | undefined): { word: string; line: string } {
  if (h && isTrouble(h.state)) return { word: stateLabel(h.state), line: explain(name, h) };
  if (!link || link.state === "connecting") return { word: "connecting", line: `Connecting to ${name}…` };
  return { word: "unreachable", line: `${unreachableText(name, link).replace(`${name} unreachable`, `${name} has been unreachable`)}.` };
}

export function RunOnField({
  choices,
  machine,
  onPick,
  wanted,
}: {
  choices: RunOnChoice[];
  machine: string | null;
  onPick: (machine: string | null) => void;
  /** Where it would have run, had that machine been reachable. */
  wanted: string | null;
}) {
  const { hubs } = useAppState();
  const health = useHealth();
  const off = choices.filter((c) => !c.ready && c.machine);
  return (
    <>
      <div className="field">
        <span className="field-label" id="launch-machine">
          Run on
        </span>
        <div className="segmented run-on" role="radiogroup" aria-labelledby="launch-machine">
          {choices.map((c) => {
            const link = c.machine ? hubs[c.machine] : undefined;
            const state = !c.ready && c.machine ? offlineText(c.machine, link, link && health[link.url]).word : null;
            const missing = c.ready && !c.projectId;
            return (
              <button
                type="button"
                key={c.machine ?? ""}
                role="radio"
                aria-checked={machine === c.machine}
                className={machine === c.machine ? "is-on" : ""}
                disabled={!c.ready}
                onClick={() => onPick(c.machine)}
                title={missing ? `Not set up on ${c.label} yet` : undefined}
              >
                {c.label}
                {(state || missing) && <span className="run-on-state"> · {state ?? "not set up"}</span>}
              </button>
            );
          })}
        </div>
      </div>
      {off.map((c) => {
        const name = c.machine!;
        const link = hubs[name];
        const busy = link?.state === "connecting";
        return (
          <p key={name} className="dialog-note run-on-line" role="status">
            <span>
              {offlineText(name, link, link && health[link.url]).line}
              {wanted === name ? ` This project's tasks usually run there.` : ""}
            </span>
            <button
              type="button"
              className="hub-retry"
              disabled={busy}
              onClick={() => {
                retryHub(name);
                if (link) void checkNow(link.url, true);
              }}
              aria-label={`Retry ${name}`}
            >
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

/** "Not set up on pc": clone it there, or add a folder that's there. */
export function NotSetUp({ machine, project }: { machine: string | null; project: Project }) {
  const where = machine ?? "This Mac";
  const name = folderName(project.repo_path);
  const [open, setOpen] = useState<"clone" | "folder" | null>(null);
  const [path, setPath] = useState("");
  const [slug, setSlug] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const browsing = useRef(false);

  async function cloneDest() {
    const theirs = Object.values(getState().projects)
      .filter((p) => (getState().machineOf[p.id] ?? null) === machine)
      .map((p) => p.repo_path);
    return cloneFolder(theirs, await homeFolderOn(machine), name);
  }

  // Where a clone would go, and the repo to clone, once either is opened.
  useEffect(() => {
    if (!open) return;
    let live = true;
    void cloneDest().then((dest) => live && dest && setPath((p) => p || dest));
    if (open === "clone" && slug === null) {
      const ask = isPreview() ? Promise.resolve("acme/" + name) : invoke<string | null>("gh_repo_slug", { path: project.repo_path });
      void ask.then((sl) => live && setSlug(sl ?? "")).catch(() => live && setSlug(""));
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

  /** Pick it from that machine's folders, rather than typing its path. An
   *  existing folder is added as it's picked; a clone's is only filled in. */
  async function browse(mode = open) {
    // Finding where to start asks that machine: a second click meanwhile
    // would open a second picker.
    if (browsing.current) return;
    browsing.current = true;
    // Where a clone would go, when no path's there yet: beside its other projects.
    const from = path.trim() || (await cloneDest().catch(() => null)) || "";
    const start = from.startsWith("/") ? from.replace(/\/[^/]*\/*$/, "") : "";
    const title = `Where ${name} is on ${where}`;
    const adds = mode === "folder";
    try {
      const picked = await pickFolderOn(machine, start || undefined, title, {
        checkoutsLead: true,
        ...(adds && { action: (n: string) => `Add ${n} on ${where}` }),
      });
      if (!picked) return;
      setPath(picked);
      setError(null);
      if (adds) await add(picked);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      browsing.current = false;
    }
  }

  const command = cloneCommand(slug || null, path.trim() || `~/${name}`);
  return (
    <div className="run-on-setup" role="group" aria-label={`Not set up on ${where}`}>
      <p className="run-on-setup-head">
        <strong>Not set up on {where}</strong>
        <span>
          <button type="button" className={`btn btn-sm${open === "clone" ? " is-on" : ""}`} onClick={() => setOpen("clone")}>
            Clone on {where}
          </button>
          <button
            type="button"
            className={`btn btn-sm${open === "folder" ? " is-on" : ""}`}
            onClick={() => {
              setOpen("folder");
              void browse("folder");
            }}
          >
            Add existing folder…
          </button>
        </span>
      </p>
      {open === "clone" && (
        <>
          <p className="dialog-note">
            Observatory can't run a clone on {where} by itself yet. Run this in a terminal on {where}, then add the folder
            below:
          </p>
          <div className="run-on-command">
            <code>{slug === null ? "Looking up the repo…" : command}</code>
            <button
              type="button"
              className="btn btn-sm"
              disabled={slug === null}
              onClick={() =>
                void writeClipboard(command).then(
                  () => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  },
                  () => flash("Couldn't copy it: select the command and copy it by hand."),
                )
              }
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </>
      )}
      {open && (
        <div className="run-on-folder">
          <input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              e.stopPropagation();
              void add();
            }}
            placeholder={`The folder on ${where}, such as /home/you/code/${name}`}
            aria-label={`Folder on ${where}`}
            spellCheck={false}
          />
          <button type="button" className="btn btn-sm" onClick={() => void browse()} disabled={busy}>
            Browse…
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void add()} disabled={busy || !path.trim()}>
            {busy ? "Adding…" : `Add on ${where}`}
          </button>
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
