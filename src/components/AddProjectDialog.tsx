// Add a project (S88), as Orca's dialog does it: Browse folder first, then
// under "Other ways to add" Clone from URL and Create new project, each into
// the projects folder (Settings › Projects) on the machine picked under On.
// ⌘O, the sidebar's ＋ (whose menu also opens each way directly), the
// palette and the empty sidebar open it. A folder that needs a word first
// (missing, not git) goes on to AddConfirmDialog (AddProject.tsx). Each way
// has the Permissions pick (AddPermissions.tsx, S100): the level every
// project it adds keeps as its own.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/sidebar/project-admission/.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useAppState } from "../nebula/store";
import { projectPermissions, type PermissionLevel } from "../nebula/cards";
import { machineList } from "../nebula/machines";
import { IS_WEB } from "../web/platform";
import { addAndOpen, browseFolder, projectsFolderOn, type RepoScan } from "../nebula/addProjectOps";
import { browseEntries, startMachine, tildify } from "../nebula/addSource";
import type { MenuItem } from "./Menu";
import { AddConfirmDialog, type AddStep } from "./AddProject";
import { CloneView } from "./AddClone";
import { CreateView, ImportView } from "./AddCreate";
import { AddPermissions } from "./AddPermissions";
import { Scrim } from "./Scrim";
import { useTopEscape } from "./useTopEscape";
import { tabLoop } from "./launch/useTabLoop";
import "./addProject.css";

/** How the dialog opens: at its start, or straight into one way. */
export type AddWay = "start" | "browse" | "clone" | "create";

type View = { kind: "start" } | { kind: "clone" } | { kind: "create" } | { kind: "import"; scan: RepoScan };

/** Where new projects go on the machine picked: the folder, and home for ~. */
export interface Place {
  folder: string | null;
  home: string | null;
}

/** Opened for something that needs a project (New task's picker, a reply's
 *  Project button): what to start from, and who gets the project's id. */
export interface AddFor {
  /** The name to create it under, or the URL to clone. */
  seed?: string;
  onAdded: (projectId: string) => void;
}

/** What each way's view gets from the dialog. */
export interface ViewProps {
  machine: string | null;
  place: Place;
  /** Back to the start, when the dialog was opened there. */
  onBack: (() => void) | null;
  onClose: () => void;
  /** Esc and the backdrop leave it alone while true (a clone running). */
  setBusy: (busy: boolean) => void;
  /** The permissions level picked for what's added, and the pick itself. */
  level: PermissionLevel;
  seed: string;
  /** Add the folder made or cloned at `path`, on the machine picked. */
  add: (path: string, kind: "create" | "clone") => Promise<void>;
  pick: (busy: boolean) => React.ReactNode;
}

// One dialog at a time, opened from anywhere (App's ⌘O, the sidebar, the palette).
// `machine` is where it starts, when the opener said; else the last one picked.
let opened: { way: AddWay; n: number; machine?: string | null; use?: AddFor } | null = null;
let lastMachine: string | null = null;
const listeners = new Set<() => void>();
const watch = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const setOpened = (o: typeof opened) => {
  opened = o;
  listeners.forEach((l) => l());
};

let count = 0;
export function openAddProject(way: AddWay = "start", machine?: string | null) {
  setOpened({ way, n: ++count, machine });
}

/** Create or clone a project for something that's waiting to use it. */
export function addProjectFor(way: "create" | "clone", machine: string | null | undefined, use: AddFor) {
  setOpened({ way, n: ++count, machine, use });
}

/** The other machines a project can be added on now: listed, and connected. */
function useReachable(): string[] {
  const { prefs, hubs } = useAppState();
  return useMemo(() => (IS_WEB ? [] : machineList(prefs).map((p) => p.name).filter((m) => hubs[m]?.state === "connected")), [prefs, hubs]);
}

/** The sidebar ＋ menu's items: Browse folder on each machine that can be
 *  reached (so a folder on pc is browsed on pc), then the other ways. */
export function useAddMenuItems(onAdd: (way: AddWay, machine?: string | null) => void): MenuItem[] {
  const reachable = useReachable();
  return [
    ...browseEntries(reachable, "This Mac").map((b) => ({ label: b.label, run: () => onAdd("browse", reachable.length ? b.machine : undefined) })),
    { label: "Clone from URL…", run: () => onAdd("clone"), separated: reachable.length > 0 },
    { label: "Create new project…", run: () => onAdd("create") },
  ];
}

/** The dialog, when it's open, and the confirm step a browsed folder needs. */
export function AddProjectHost() {
  const o = useSyncExternalStore(watch, () => opened);
  const [step, setStep] = useState<AddStep | null>(null);
  const close = useCallback(() => setOpened(null), []);
  return (
    <>
      {o && (
        <AddProjectDialog
          key={o.n}
          initial={o.way}
          asked={o.machine}
          use={o.use}
          onClose={close}
          onStep={(s) => {
            close();
            setStep(s);
          }}
        />
      )}
      {step && <AddConfirmDialog step={step} onDone={setStep} />}
    </>
  );
}

const WAYS = [
  { id: "browse", title: "Browse folder", note: "A project folder, a git repo, or a folder of repos" },
  { id: "clone", title: "Clone from URL", note: "Copy a repository from GitHub or any git URL" },
  { id: "create", title: "Create new project", note: "A new git repository, ready for worktrees" },
] as const;

function WayGlyph({ id }: { id: (typeof WAYS)[number]["id"] }) {
  const d = {
    browse: "M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h3l1.5 1.5H14a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 13z",
    clone: "M9 3v8m0 0L5.5 7.5M9 11l3.5-3.5M3.5 12.5v1A1.5 1.5 0 0 0 5 15h8a1.5 1.5 0 0 0 1.5-1.5v-1",
    create: "M9 3.5v11M3.5 9h11",
  }[id];
  return (
    <svg className="add-way-glyph" viewBox="0 0 18 18" width="18" height="18" aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const TITLES: Record<View["kind"], string> = {
  start: "Add a project",
  clone: "Clone from URL",
  create: "Create new project",
  import: "Import repositories",
};

function AddProjectDialog({
  initial,
  asked,
  use,
  onClose,
  onStep,
}: {
  initial: AddWay;
  asked: string | null | undefined;
  use: AddFor | undefined;
  onClose: () => void;
  onStep: (s: AddStep) => void;
}) {
  const { prefs, hubs } = useAppState();
  const machines = useMemo(() => (IS_WEB ? [] : machineList(prefs).map((p) => p.name)), [prefs]);
  const reachable = useReachable();
  const [machine, setMachine] = useState<string | null>(() => startMachine(asked, lastMachine, reachable));
  const [place, setPlace] = useState<Place>({ folder: null, home: null });
  const [placed, setPlaced] = useState(false);
  const [view, setView] = useState<View>({ kind: initial === "clone" || initial === "create" ? initial : "start" });
  const [browsing, setBrowsing] = useState(initial === "browse");
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [level, setLevel] = useState<PermissionLevel>(() => projectPermissions(null, prefs.permissionsDefault).level);
  const ways = useRef<(HTMLButtonElement | null)[]>([]);
  const fromStart = initial === "start";

  // Where new projects go on the machine picked; Settings' choice is read again as it changes.
  useEffect(() => {
    let live = true;
    const got = (p: Place) => {
      if (!live) return;
      setPlace(p);
      setPlaced(true);
    };
    void projectsFolderOn(machine).then(got, () => got({ folder: null, home: null }));
    return () => {
      live = false;
    };
  }, [machine, prefs.projectsFolder]);

  // The next add starts where this one is.
  useEffect(() => {
    lastMachine = machine;
  }, [machine]);

  const back = useCallback(() => setView({ kind: "start" }), []);
  const onBack = fromStart ? back : null;

  // Browse folder: the picker on its own, starting in the projects folder,
  // then what the folder needs. Only a new Browse starts it, not a new place.
  useEffect(() => {
    if (!browsing || !placed) return;
    let live = true;
    void browseFolder(machine, level, place.folder ?? undefined)
      .then((r) => {
        if (!live) return;
        setBrowsing(false);
        if (r.kind === "done") onClose();
        else if (r.kind === "cancelled") return fromStart ? undefined : onClose();
        else if (r.kind === "import") setView({ kind: "import", scan: r.scan });
        else onStep({ ...r, machine, level });
      })
      .catch((e) => {
        if (!live) return;
        setBrowsing(false);
        onStep({ kind: "error", path: "", message: `Couldn't open the folder picker: ${e instanceof Error ? e.message : String(e)}`, machine, level });
      });
    return () => {
      live = false;
    };
  }, [browsing, placed]);

  const choose = (id: (typeof WAYS)[number]["id"]) => (id === "browse" ? setBrowsing(true) : setView({ kind: id }));

  useEffect(() => {
    if (view.kind === "start" && !browsing) ways.current[cursor]?.focus();
  }, [view.kind, browsing, cursor]);

  // It can be over New task, which mustn't close with it.
  useTopEscape(() => {
    if (busy || browsing) return;
    if (view.kind !== "start" && onBack) onBack();
    else onClose();
  });

  // Nor may the keys reach New task's Start from here, even while a clone has
  // every control in this one off and there's nothing for Tab to stop on.
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!use) return;
    const under = [...document.querySelectorAll<HTMLElement>(".scrim")].filter((el) => !el.inert && !el.contains(box.current));
    under.forEach((el) => (el.inert = true));
    return () => under.forEach((el) => (el.inert = false));
  }, [use]);

  // The picker is up on its own: the dialog waits out of the way.
  if (browsing) return null;

  const pick = (off: boolean) => <AddPermissions level={level} onPick={setLevel} disabled={off} />;
  const add = async (path: string, kind: "create" | "clone") => {
    const id = await addAndOpen(machine, path, kind, level, false, !use);
    use?.onAdded(id);
  };
  const props: ViewProps = { machine, place, onBack, onClose, setBusy, level, pick, seed: use?.seed ?? "", add };
  const where = tildify(place.folder ?? "", place.home) || "your projects folder";
  return (
    <Scrim returnFocus={!!use} onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={box} className="dialog add-project" onKeyDown={tabLoop} role="dialog" aria-modal="true" aria-labelledby="add-project-title">
        <header className="add-head">
          <h2 id="add-project-title">{TITLES[view.kind]}</h2>
          {machines.length > 0 && (
            <div className="add-on" role="group" aria-label="On">
              <span className="add-on-label">On</span>
              <div className="segmented">
                {[null, ...machines].map((m) => {
                  const down = m !== null && hubs[m]?.state !== "connected";
                  return (
                    <button
                      key={m ?? ""}
                      type="button"
                      className={machine === m ? "is-on" : ""}
                      aria-pressed={machine === m}
                      disabled={busy || down}
                      title={down ? `${m} can't be reached now` : undefined}
                      onClick={() => setMachine(m)}
                    >
                      {m ?? (IS_WEB ? "This machine" : "This Mac")}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </header>

        {view.kind === "start" && (
          <>
            <div
              className="add-ways"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  choose(WAYS[cursor].id);
                } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setCursor((c) => (c + (e.key === "ArrowDown" ? 1 : WAYS.length - 1)) % WAYS.length);
                }
              }}
            >
              {WAYS.map((w, i) => (
                <div key={w.id} className="add-way-slot">
                  {i === 1 && <p className="add-other">Other ways to add</p>}
                  <button
                    ref={(el) => {
                      ways.current[i] = el;
                    }}
                    type="button"
                    className={`add-way${i === 0 ? " is-main" : ""}${cursor === i ? " is-cursor" : ""}`}
                    tabIndex={cursor === i ? 0 : -1}
                    onFocus={() => setCursor(i)}
                    onMouseEnter={() => setCursor(i)}
                    onClick={() => choose(w.id)}
                  >
                    <WayGlyph id={w.id} />
                    <span className="add-way-text">
                      <span className="add-way-title">{w.title}</span>
                      <span className="add-way-note">{w.id === "browse" ? w.note : `${w.note}, into ${where}`}</span>
                    </span>
                  </button>
                </div>
              ))}
            </div>
            {pick(false)}
            <footer className="dialog-foot">
              <span className="hint">
                <kbd>↑</kbd>
                <kbd>↓</kbd> to move, <kbd>↵</kbd> to choose
              </span>
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
            </footer>
          </>
        )}
        {view.kind === "clone" && <CloneView {...props} />}
        {view.kind === "create" && <CreateView {...props} />}
        {view.kind === "import" && <ImportView {...props} onBack={back} scan={view.scan} />}
      </div>
    </Scrim>
  );
}
