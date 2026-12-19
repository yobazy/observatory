// One project's page in Settings › Projects: everything about how its tasks
// run, in grouped cards, saved as each is changed like the rest of Settings.
// The card's values stay where they always were (cards.ts, localStorage), and
// the commands in nebula's config.json. A project without a card yet shows
// the one drafted from its files, saved the first time something changes.
// Home's plain folder (`folder:<path>`) gets the same page, minus what only a
// project has.
import { useEffect, useMemo, useState } from "react";
import { readCardSources } from "../nebula/client";
import {
  clearHome,
  draftCard,
  draftChecks,
  homeCard,
  isFolderKey,
  patchCard,
  splitList,
  withConcurrency,
  withPolicy,
  type CardSources,
  type ProjectCard,
} from "../nebula/cards";
import { setLevel } from "../nebula/machineLevelRunner";
import { projectSetting, writeProjectSetting, type Settings } from "../nebula/settings";
import { DEFAULTS_PAGE } from "../nebula/settingsRows";
import { flash, getState, setState, useAppState } from "../nebula/store";
import type { Project } from "../nebula/types";
import { Group, Setting, Switch, TextSetting } from "./SettingsKit";
import { ProjectIcon } from "./ProjectIcon";
import { CareRow, LeadRow, PermissionsRow, TextAreaSetting } from "./ProjectPageRows";
import { ProjectMainSync } from "./SyncSettings";
import { SharedFilesRow } from "./SharedFilesRow";
import { ProjectBaseRow } from "./StartFrom";

/** A page in Projects: a project's, or Home's plain folder's. */
export interface ProjectTarget {
  key: string;
  name: string;
  folder: string;
  project?: Project;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const tilde = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");
const lines = (text: string) =>
  text
    .split("\n")
    .map((c) => c.trim())
    .filter(Boolean);

/** What a draft was read from, for the note under the page's name. */
const draftedFrom = (s: CardSources) => {
  const files = s.files.filter((f) => !f.path.startsWith(".claude/")).map((f) => f.path);
  return files.length ? `Drafted from ${files.join(", ")}.` : "Nothing to draft from: no CLAUDE.md, AGENTS.md or README.";
};

export function ProjectPage({ target, saved, settings, onCommands }: { target: ProjectTarget; saved: ProjectCard | null; settings: Settings; onCommands: () => void }) {
  const { key, folder, project, name } = target;
  const folderHome = isFolderKey(key);
  const [sources, setSources] = useState<CardSources | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  // Read the folder every time: a saved card needs to know whether worktrees
  // are possible, and Redraft needs the files.
  useEffect(() => {
    let live = true;
    setSources(null);
    setReadError(null);
    readCardSources(folder)
      .then((s) => live && setSources(s))
      .catch((e) => live && setReadError(errText(e)));
    return () => {
      live = false;
    };
  }, [folder]);

  const draft = useMemo(() => {
    const d = draftCard(sources ?? { files: [], isGitRepo: !folderHome });
    return folderHome ? { ...withPolicy(d, "shared"), isHome: true, homeFolder: folder } : d;
  }, [sources, folderHome, folder]);
  const card = saved ?? draft;
  // A folder with no git can't have worktrees, so it runs everything Shared,
  // and a card saved Own worktree before is saved Shared with any change.
  const canIsolate = !folderHome && sources?.isGitRepo !== false;
  const patch = (p: Partial<ProjectCard>) =>
    patchCard(key, !canIsolate && card.policy === "isolated" && !p.policy ? { ...p, policy: "shared" } : p, draft);
  // Not saved yet and the folder still being read: nothing to draft from yet.
  const reading = !saved && !sources && !readError;

  const commit = async (field: string, v: string) => {
    if (!project) return;
    try {
      await writeProjectSetting(project.repo_path, field, v);
      onCommands();
    } catch (e) {
      flash(`Couldn't save: ${errText(e)}`);
    }
  };

  return (
    <div className="project-page" data-project-page={key}>
      <header className="project-page-head">
        {project ? <ProjectIcon project={project} size={28} /> : <span className="project-page-home" aria-hidden>⌂</span>}
        <div className="project-page-title">
          <h2>{folderHome ? "Home" : name}</h2>
          <p className="setting-hint is-shown" title={folder}>
            {tilde(folder)}
          </p>
        </div>
      </header>
      {!saved && (
        <p className="setting-hint project-page-draft is-shown">
          {readError
            ? `Couldn't read the folder: ${readError}.`
            : sources
              ? `${draftedFrom(sources)} Not saved yet: your first change here saves it.`
              : "Reading the project…"}
        </p>
      )}

      {!reading && (
        <>
          <Group title={folderHome ? "This folder" : "What lives here"} note="Dispatch reads this to route tasks">
            <Setting id="project-description" stack>
              <div className="setting-text">
                <label className="setting-label" htmlFor="proj-desc">
                  Description
                </label>
                <span className="setting-hint">
                  What lives in the project, so the router knows which tasks belong.{" "}
                  {sources && saved && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        const d = draftCard(sources);
                        patch({ description: d.description, skills: d.skills, skillNotes: d.skillNotes, checks: d.checks });
                        flash(`Redrafted ${name} from its files`);
                      }}
                    >
                      Redraft from files
                    </button>
                  )}
                </span>
              </div>
              <TextAreaSetting id="proj-desc" rows={3} value={card.description} placeholder="What lives here, so the router knows which tasks belong." onCommit={(description) => patch({ description })} />
            </Setting>
            <Setting id="project-skills">
              <div className="setting-text">
                <label className="setting-label" htmlFor="proj-skills">
                  Skills
                </label>
                <span className="setting-hint">Folder names under .claude/skills, comma between them.</span>
              </div>
              <TextSetting
                id="proj-skills"
                value={card.skills.join(", ")}
                placeholder="apply, tracker"
                onCommit={(text) => {
                  const skills = splitList(text);
                  patch({ skills, skillNotes: Object.fromEntries(Object.entries(card.skillNotes).filter(([k]) => skills.includes(k))) });
                }}
              />
            </Setting>
            <Setting id="project-task-kinds">
              <div className="setting-text">
                <label className="setting-label" htmlFor="proj-kinds">
                  Task kinds
                </label>
                <span className="setting-hint">Kinds of task that belong here.</span>
              </div>
              <TextSetting id="proj-kinds" value={card.taskKinds.join(", ")} placeholder="job applications, outreach" onCommit={(t) => patch({ taskKinds: splitList(t) })} />
            </Setting>
          </Group>

          {project && (
            <Group title="Commands" note="saved in nebula's settings, shared with the TUI">
              <Setting id="project-run">
                <div className="setting-text">
                  <label className="setting-label" htmlFor="set-run">
                    Run command
                  </label>
                  <span className="setting-hint">What Start runs in a worktree, e.g. npm run dev. Empty uses the checkout's .nebula.json "run".</span>
                </div>
                <TextSetting key={`run-${key}`} id="set-run" value={projectSetting(settings, project.repo_path, "run_command")} placeholder=".nebula.json" onCommit={(v) => void commit("run_command", v)} />
              </Setting>
              <Setting id="project-open">
                <div className="setting-text">
                  <label className="setting-label" htmlFor="set-open">
                    Open command
                    <span className="setting-tag">TUI</span>
                  </label>
                  <span className="setting-hint">
                    What the TUI's ⇧O runs to open a worktree, e.g. open http://localhost:3000. Empty uses the checkout's .nebula.json "open".
                  </span>
                </div>
                <TextSetting key={`open-${key}`} id="set-open" value={projectSetting(settings, project.repo_path, "open_command")} placeholder=".nebula.json" onCommit={(v) => void commit("open_command", v)} />
              </Setting>
            </Group>
          )}

          <Group title="How tasks run">
            {/* Without git there are no worktrees: shown, and saved on the next change, as Shared. */}
            <WhereRow card={canIsolate || card.policy === "shared" ? card : withPolicy(card, "shared")} canIsolate={canIsolate} patch={patch} />
            {canIsolate && project && <ProjectBaseRow repo={project.repo_path} card={card} settings={settings} patch={patch} />}
            {canIsolate && (
              <Setting id="project-push">
                <div className="setting-text">
                  <label className="setting-label" htmlFor="proj-push">
                    Push after every turn
                  </label>
                  <span className="setting-hint">Fast-forward only, never forced. Only commits go, and never the main branch.</span>
                </div>
                <Switch id="proj-push" on={card.pushAfterTurn} onChange={(on) => patch({ pushAfterTurn: on })} />
              </Setting>
            )}
            {canIsolate && project && <ProjectMainSync repo={project.repo_path} />}
            {canIsolate && project && <SharedFilesRow card={card} root={project.repo_path} patch={patch} />}
            {canIsolate && (
              <Setting id="project-scripts" stack>
                <div className="setting-text">
                  <label className="setting-label" htmlFor="proj-setup">
                    Worktree scripts
                  </label>
                  <span className="setting-hint">
                    Each runs in the worktree with OBSERVATORY_ROOT_PATH, OBSERVATORY_WORKTREE_PATH and OBSERVATORY_WORKSPACE_NAME set, for up to 2
                    minutes. Setup's output goes to .observatory/setup.log in the worktree; a failure is shown but doesn't stop the thread.
                  </span>
                </div>
                <TextSetting id="proj-setup" value={card.setupCommand ?? ""} placeholder="Setup, run in each new worktree: npm install" onCommit={(v) => patch({ setupCommand: v || undefined })} />
                <TextSetting id="proj-archive" value={card.archiveCommand ?? ""} placeholder="Archive, run before one is removed" onCommit={(v) => patch({ archiveCommand: v || undefined })} />
                <span className="project-inline">
                  <Switch id="proj-orca-yaml" on={card.useOrcaYaml === true} onChange={(on) => patch({ useOrcaYaml: on || undefined })} />
                  <label htmlFor="proj-orca-yaml" className="setting-hint">
                    Else use orca.yaml's scripts from the main checkout
                  </label>
                </span>
              </Setting>
            )}
          </Group>

          <Group title="Permissions and checks">
            <PermissionsRow card={card} folder={folder} saved={saved} project={project ?? undefined} onPick={(permissions) => (project ? void setLevel(project, permissions, draft) : patch({ permissions }))} />
            {/* A plain folder's threads have no project, so no project care reaches them. */}
            {!folderHome && <CareRow card={card} patch={patch} />}
            {!folderHome && (
              <Setting id="project-scope">
                <div className="setting-text">
                  <label className="setting-label" htmlFor="proj-scope">
                    Keep threads to this project
                  </label>
                  <span className="setting-hint">
                    {card.scopeOff !== true
                      ? "Threads work freely in their own worktree, and ask before they edit elsewhere in the project or read, edit or start threads outside it."
                      : "Threads here may reach other projects and folders. Who started each thread is still recorded."}
                  </span>
                </div>
                <Switch id="proj-scope" on={card.scopeOff !== true} onChange={(on) => patch({ scopeOff: on ? undefined : true })} />
              </Setting>
            )}
            {!folderHome && <ChecksRow card={card} sources={sources} patch={patch} />}
            {!folderHome && <BudgetRow card={card} patch={patch} />}
          </Group>

          {project && (
            <Group title="Lead">
              <LeadRow project={project} />
            </Group>
          )}

          <Group title="Home">
            <HomeRows target={target} card={card} patch={patch} />
          </Group>
        </>
      )}
    </div>
  );
}

/** Own worktree or the main checkout, and how many at once in the checkout. */
function WhereRow({ card, canIsolate, patch }: { card: ProjectCard; canIsolate: boolean; patch: (p: Partial<ProjectCard>) => void }) {
  const [cap, setCap] = useState(String(card.concurrency));
  useEffect(() => setCap(String(card.concurrency)), [card.concurrency]);
  return (
    <Setting id="project-where" stack>
      <div className="setting-text">
        <span className="setting-label" id="proj-where">
          Where tasks run
        </span>
        <span className="setting-hint">
          {card.policy === "isolated"
            ? "Each task gets its own worktree, so tasks never step on each other."
            : canIsolate
              ? "Tasks run side by side in the main checkout. Pick this when the project keeps its own locks."
              : "This folder isn't a git repo, so tasks run in it side by side."}
        </span>
      </div>
      <span className="project-inline">
        <span className="segmented" role="radiogroup" aria-labelledby="proj-where">
          {(["isolated", "shared"] as const).map((p) => (
            <button
              type="button"
              key={p}
              role="radio"
              aria-checked={card.policy === p}
              className={card.policy === p ? "is-on" : ""}
              disabled={p === "isolated" && !canIsolate}
              onClick={() => {
                const next = withPolicy(card, p);
                patch({ policy: next.policy, concurrency: next.concurrency });
              }}
            >
              {p === "isolated" ? "Own worktree" : "Main checkout"}
            </button>
          ))}
        </span>
        {card.policy === "shared" && (
          <label className="card-cap">
            at most
            <input
              type="number"
              min={1}
              max={16}
              value={cap}
              onChange={(e) => setCap(e.target.value)}
              onBlur={() => {
                const n = withConcurrency(card, Number(cap)).concurrency;
                setCap(String(n));
                if (n !== card.concurrency) patch({ concurrency: n });
              }}
              aria-label="Tasks at once"
            />
            at once
          </label>
        )}
      </span>
    </Setting>
  );
}

/** The check before done: on or off for this project, and its commands. */
function ChecksRow({ card, sources, patch }: { card: ProjectCard; sources: CardSources | null; patch: (p: Partial<ProjectCard>) => void }) {
  const { prefs } = useAppState();
  // A card saved before checks existed gets its draft once the folder is read.
  const checks = card.checks ?? (sources ? draftChecks(sources.files) : []);
  const on = card.reviewOff !== true;
  return (
    <Setting id="project-checks" stack>
      <div className="setting-text">
        <label className="setting-label" htmlFor="proj-checks">
          Checks
        </label>
        <span className="setting-hint">
          Check finished work before it shows as done. These run in the checkout, one per line, then a read-only reviewer reads the result.
        </span>
        {on && prefs.reviewOn !== true && (
          <span className="setting-hint is-shown">Check before done is off in Settings, so only Careful threads are checked.</span>
        )}
      </div>
      <span className="project-inline">
        <Switch id="proj-checks" on={on} onChange={(v) => patch({ reviewOff: v ? undefined : true })} />
        <span className="setting-hint">{on ? "On" : "Off for this project"}</span>
      </span>
      {on && (
        <TextAreaSetting
          id="proj-check-list"
          rows={2}
          value={checks.join("\n")}
          placeholder="npm test"
          label="Check commands, one per line"
          onCommit={(text) => patch({ checks: lines(text) })}
        />
      )}
    </Setting>
  );
}

function BudgetRow({ card, patch }: { card: ProjectCard; patch: (p: Partial<ProjectCard>) => void }) {
  const shown = card.dailyBudget ? String(card.dailyBudget) : "";
  const [budget, setBudget] = useState(shown);
  useEffect(() => setBudget(shown), [shown]);
  return (
    <Setting id="project-budget">
      <div className="setting-text">
        <label className="setting-label" htmlFor="proj-budget">
          Daily budget
        </label>
        <span className="setting-hint">Past this today, its Dispatch tasks wait. Running ones carry on.</span>
      </div>
      <span className="budget-input">
        $
        <input
          id="proj-budget"
          type="number"
          min={0}
          step={5}
          inputMode="decimal"
          value={budget}
          onChange={(e) => setBudget(e.target.value)}
          onBlur={() => {
            const n = Number(budget) > 0 ? Number(budget) : undefined;
            if (n !== card.dailyBudget) patch({ dailyBudget: n });
          }}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          placeholder="none"
          aria-label="Daily budget in dollars"
        />
      </span>
    </Setting>
  );
}

/** Use as Home (or, for Home's own folder, stop), and how Home books time. */
function HomeRows({ target, card, patch }: { target: ProjectTarget; card: ProjectCard; patch: (p: Partial<ProjectCard>) => void }) {
  const folderHome = isFolderKey(target.key);
  const home = homeCard();
  const elsewhere = home && home.key !== target.key ? (isFolderKey(home.key) ? "a folder" : (getState().projects[home.key]?.name ?? "another project")) : null;
  return (
    <>
      <Setting id="project-home">
        <div className="setting-text">
          <label className="setting-label" htmlFor="proj-home">
            Use as Home
          </label>
          <span className="setting-hint">Errands and scheduling run here.</span>
          {!card.isHome && elsewhere && <span className="setting-hint is-shown">Home moves here from {elsewhere}.</span>}
        </div>
        {folderHome ? (
          <button
            type="button"
            id="proj-home"
            className="btn btn-sm"
            onClick={() => {
              clearHome();
              setState({ settingsProject: DEFAULTS_PAGE });
              flash("No Home set");
            }}
          >
            Stop using as Home
          </button>
        ) : (
          <Switch
            id="proj-home"
            on={card.isHome}
            onChange={(on) => {
              patch({ isHome: on, homeFolder: on ? target.folder : null });
              flash(on ? `${target.name} is Home` : `${target.name} isn't Home any more`);
            }}
          />
        )}
      </Setting>
      {card.isHome && (
        <Setting id="project-scheduling" stack>
          <div className="setting-text">
            <label className="setting-label" htmlFor="proj-sched">
              Scheduling
            </label>
            <span className="setting-hint">How Home books time for tasks that are yours. Empty: they wait on the board as checkboxes.</span>
          </div>
          <TextAreaSetting
            id="proj-sched"
            rows={3}
            value={card.schedulingInstruction}
            placeholder="Check my calendar, ask me for a time, then book it."
            onCommit={(schedulingInstruction) => patch({ schedulingInstruction })}
          />
        </Setting>
      )}
    </>
  );
}
