// The rows of a project's page (ProjectPage.tsx) that follow the app's
// defaults, the defaults page itself, and the lead's row. A value a project
// doesn't set is shown as "Use global (…)", with the default it follows under
// it, as Orca's repository settings show theirs.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// components/settings/repository/worktrees/RepositoryWorktreeDefaultsSection.tsx
// and components/settings/page/setting-ownership.ts
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CARE_DEFAULTS, careDefaultLabel, careDefaultOf, type CareDefault } from "../nebula/care";
import { PERMISSION_LABELS, allCards, homeCard, isFolderKey, permissionOf, projectCare, projectPermissions, saveCard, useCards, type PermissionLevel, type ProjectCard } from "../nebula/cards";
import { ownStricter, switchedToDefault } from "../nebula/permissions";
import { leadState } from "../nebula/lead";
import { levelOf } from "../nebula/leadLevel";
import { levelFlash, setLeadLevel } from "../nebula/leadRunner";
import { flash, getState, openSettings, projectTwins, setState, sortedProjects, useAppState } from "../nebula/store";
import { copiesOf, machinesLine, thereLine } from "../nebula/machineLevel";
import { levelSaid, levelsVersion, readFailed, readLevels, setLevelThere, watchLevels } from "../nebula/machineLevelRunner";
import { ConfirmDialog, type ConfirmDialogSpec } from "./Dialogs";
import { savePrefs } from "../nebula/theme";
import type { Project } from "../nebula/types";
import { LevelPicker } from "./LeadCard";
import { LeadStateMark, openLeadSettings } from "./LeadDialog";
import { PermissionLog } from "./PermissionLog";
import { LeadDecides } from "./LeadDecides";
import { Group, More, Setting, Where } from "./SettingsKit";
import { MainSyncDefault } from "./SyncSettings";
import { ProjectsFolderRow } from "./ProjectsFolderSetting";
import { PERMISSION_CHOICES, PERMISSION_LINES, PERMISSION_NOTES } from "../nebula/settingsPages";

// The levels and their words are the phone's too (settingsPages.ts, S95).
const LEVELS: PermissionLevel[] = PERMISSION_CHOICES.map((c) => c.id);
export { PERMISSION_NOTES };

const careNote = (c: CareDefault) => CARE_DEFAULTS.find((x) => x.id === c)!.note;

/** A picker whose first choice is the app's default, named in it. */
function InheritPick<T extends string>(p: { id: string; value: T | undefined; global: T; choices: { id: T; label: string }[]; onPick: (v: T | undefined) => void }) {
  return (
    <select id={p.id} className="setting-input" value={p.value ?? ""} onChange={(e) => p.onPick((e.target.value || undefined) as T | undefined)}>
      <option value="">Default ({p.choices.find((c) => c.id === p.global)?.label ?? p.global})</option>
      {p.choices.map((c) => (
        <option key={c.id} value={c.id}>
          {c.label}
        </option>
      ))}
    </select>
  );
}

/** Where a value that isn't set here comes from, and the way there. */
function FromDefault({ row }: { row: "permissions-default" | "care-default" }) {
  return (
    <button
      type="button"
      className="link-btn"
      onClick={() => (row === "care-default" ? openSettings({ tab: "Projects", row: "care-default" }) : openSettings({ tab: "Projects", row: "permissions-default" }))}
    >
      Edit default
    </button>
  );
}

export function PermissionsRow({ card, folder, saved, project, onPick }: { card: ProjectCard; folder: string; saved: ProjectCard | null; project?: Project; onPick: (level: PermissionLevel | undefined) => void }) {
  const { prefs, machineOf } = useAppState();
  const { level, from } = projectPermissions(card, prefs.permissionsDefault);
  const global = projectPermissions(null, prefs.permissionsDefault).level;
  return (
    <Setting id="project-permissions">
      <div className="setting-text">
        <label className="setting-label" htmlFor="proj-perms">
          Permissions
        </label>
        <span className="setting-hint">
          {PERMISSION_LINES[level]} <More>{PERMISSION_NOTES[level]}</More>
          {from === "global" && (
            <>
              {" · "}
              <FromDefault row="permissions-default" />
            </>
          )}
        </span>
      </div>
      <InheritPick
        id="proj-perms"
        value={permissionOf(card.permissions)}
        global={global}
        choices={LEVELS.map((id) => ({ id, label: PERMISSION_LABELS[id] }))}
        onPick={onPick}
      />
      {project && <PermissionsThere project={project} />}
      {level === "review" && project && <LeadDecides card={card} project={project} />}
      {level === "review" && (saved || from === "global") && <PermissionLog root={folder} machine={(project && machineOf[project.id]) ?? null} />}
    </Setting>
  );
}

/** Beside a project's folder at the top of its page: the machines it's on,
 *  when that isn't this Mac alone. */
export function ProjectMachines({ project }: { project: Project }) {
  const app = useAppState();
  const line = machinesLine(app.machineOf[project.id], copiesOf(project.id, projectTwins(app), app.projects, app.machineOf));
  return line ? <span className="project-page-machines"> · {line}</span> : null;
}

/** Under a project's Permissions: the level each other machine holds for its
 *  copy of the project (machineLevel.ts). The list shows the copies as one
 *  project, and a level picked above is this Mac's alone, so "it runs free"
 *  here says nothing of pc's threads until this says so too. */
function PermissionsThere({ project }: { project: Project }) {
  const app = useAppState();
  const copies = copiesOf(project.id, projectTwins(app), app.projects, app.machineOf);
  // Ask again on opening the page: a machine that connected since has its say.
  const connected = copies.filter((c) => app.hubs[c.machine]?.state === "connected").length;
  useEffect(() => void (connected && readLevels()), [connected]);
  if (!copies.length) return null;
  return (
    <div className="perm-there">
      {copies.map(({ project: p, machine }) => (
        <LevelThere key={p.id} project={p} machine={machine} up={app.hubs[machine]?.state === "connected"} />
      ))}
    </div>
  );
}

/** One machine's level for its copy: what that machine last said, never a
 *  guess from this Mac's card or default. */
function LevelThere({ project, machine, up }: { project: Project; machine: string; up: boolean }) {
  useSyncExternalStore(watchLevels, levelsVersion);
  const level = levelSaid(project.id);
  // The pick shows while it's on its way, then what the machine holds.
  const [picked, setPicked] = useState<PermissionLevel | null>(null);
  const id = `proj-perms-${project.id}`;
  const pick = async (to: PermissionLevel) => {
    // One at a time; the select stays as it is, so the keyboard stays on it.
    if (picked) return;
    setPicked(to);
    const done = await setLevelThere(project, to);
    setPicked(null);
    if (done) flash(`${project.name} on ${machine}: ${PERMISSION_LABELS[to]}`);
  };
  return (
    <div className="perm-there-row">
      <div className="setting-text">
        <label className="setting-label" htmlFor={id}>
          On {machine}
        </label>
        <span className="setting-hint">{thereLine(machine, up, level !== undefined || (readFailed(machine) ? "failed" : false))}</span>
      </div>
      <select id={id} className="setting-input" value={picked ?? level ?? ""} disabled={!up} onChange={(e) => void pick(permissionOf(e.target.value) ?? "ask")}>
        {level === undefined && !picked && (
          <option value="" disabled>
            Not read yet
          </option>
        )}
        {LEVELS.map((l) => (
          <option key={l} value={l}>
            {PERMISSION_LABELS[l]}
          </option>
        ))}
      </select>
    </div>
  );
}

export function CareRow({ card, patch }: { card: ProjectCard; patch: (p: Partial<ProjectCard>) => void }) {
  const { prefs } = useAppState();
  const { level, from } = projectCare(card, prefs.careDefault);
  const global = projectCare(null, prefs.careDefault).level;
  return (
    <Setting id="project-care">
      <div className="setting-text">
        <label className="setting-label" htmlFor="proj-care">
          Care
        </label>
        <span className="setting-hint">
          {careNote(level)} <More>For threads that don't pick their own, in New task or their menu.</More>
          {from === "global" && (
            <>
              {" · "}
              <FromDefault row="care-default" />
            </>
          )}
        </span>
      </div>
      <InheritPick
        id="proj-care"
        value={careDefaultOf(card.care)}
        global={global}
        choices={CARE_DEFAULTS.map((c) => ({ id: c.id, label: c.label }))}
        onPick={(care) => patch({ care })}
      />
    </Setting>
  );
}

/** The projects that set their own value instead of the default, as links to their pages. */
function OwnValues({ of }: { of: (card: ProjectCard) => string | null }) {
  const app = useAppState();
  const cards = useCards();
  const own = sortedProjects(app).flatMap((p) => {
    const v = cards[p.id] ? of(cards[p.id]) : null;
    return v ? [{ p, v }] : [];
  });
  if (!own.length) return null;
  return (
    <span className="setting-own">
      Set their own:{" "}
      {own.map(({ p, v }, i) => (
        <span key={p.id}>
          {i > 0 && ", "}
          <button type="button" className="link-btn" onClick={() => setState({ settingsProject: p.id })}>
            {p.name}
          </button>{" "}
          ({v})
        </span>
      ))}
    </span>
  );
}

/** Settings › Projects › Defaults: what a project that sets nothing follows. */
export function ProjectDefaults({ titled }: { /** Among other pages' rows (a search): say whose these are. */ titled?: boolean } = {}) {
  const app = useAppState();
  const cards = useCards();
  const { prefs } = app;
  const perms = projectPermissions(null, prefs.permissionsDefault).level;
  const care = projectCare(null, prefs.careDefault).level;
  const [confirm, setConfirm] = useState<ConfirmDialogSpec | null>(null);
  const setPerms = (v: PermissionLevel) => {
    void savePrefs({ ...getState().prefs, permissionsDefault: v === "ask" ? undefined : v });
    flash(`Projects without their own: ${PERMISSION_LABELS[v]}`);
  };
  const pickPerms = (v: PermissionLevel) => {
    if (v !== "free") return setPerms(v);
    // Run free for every project that doesn't pick, cards saved as Ask me before defaults among them: say which first.
    const following = sortedProjects(app)
      .filter((p) => !app.machineOf[p.id] && !permissionOf(cards[p.id]?.permissions))
      .map((p) => p.name);
    // Home's plain folder follows the default too (permissions.ts).
    const home = homeCard(cards);
    if (home && isFolderKey(home.key) && !permissionOf(home.card.permissions)) following.push("Home's folder");
    // The ones that set Ask me or Reviewer approves on their own can be switched with it.
    // Another machine's projects keep the level that machine holds (machineLevel.ts).
    const own = ownStricter(cards, sortedProjects(app).filter((p) => !app.machineOf[p.id]));
    const named = own.map((o) => `${o.name} (${PERMISSION_LABELS[o.level]})`);
    const listed = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0];
    setConfirm({
      kind: "confirm",
      title: "Let projects run free?",
      message: [
        following.length
          ? `Claude threads in ${following.join(", ")} would never ask: commands, edits and tools would run anywhere on the machine, within Run free's fixed limits.`
          : "No project follows the default today.",
        own.length ? `${listed} ${own.length === 1 ? "sets its" : "set their"} own level.` : "A project can keep Ask me on its own page.",
      ].join(" "),
      confirm: "Run free",
      tick: own.length ? { label: "Switch these to Run free too", on: true } : undefined,
      onConfirm: async (ticked) => {
        setPerms("free");
        for (const [key, card] of Object.entries(switchedToDefault(allCards(), own, ticked))) saveCard(key, card);
      },
    });
  };
  return (
    <Group title={titled ? "Defaults for every project" : undefined}>
      {confirm && <ConfirmDialog d={confirm} onClose={() => setConfirm(null)} />}
      <ProjectsFolderRow />
      <Setting id="permissions-default">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-perms-default">
            Permissions{" "}
            <Where />
          </label>
          <span className="setting-hint">
            {PERMISSION_LINES[perms]} <More>{PERMISSION_NOTES[perms]}</More>
          </span>
          <OwnValues of={(c) => (permissionOf(c.permissions) ? PERMISSION_LABELS[c.permissions!] : null)} />
        </div>
        <select
          id="set-perms-default"
          className="setting-input"
          value={perms}
          onChange={(e) => pickPerms(permissionOf(e.target.value) ?? "ask")}
        >
          {LEVELS.map((l) => (
            <option key={l} value={l}>
              {PERMISSION_LABELS[l]}
            </option>
          ))}
        </select>
      </Setting>
      <Setting id="care-default">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-care-default">
            Care
          </label>
          <span className="setting-hint">
            {careNote(care)}{" "}
            <More>
              For a thread when neither it nor its project picks one.
              {care === "careful" && " A project with its checks turned off keeps them off."}
            </More>
          </span>
          <OwnValues of={(c) => (careDefaultOf(c.care) ? careDefaultLabel(c.care!) : null)} />
        </div>
        <select
          id="set-care-default"
          className="setting-input"
          value={care}
          onChange={(e) => {
            const v = careDefaultOf(e.target.value);
            void savePrefs({ ...prefs, careDefault: v === "standard" ? undefined : v });
          }}
        >
          {CARE_DEFAULTS.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </Setting>
      <MainSyncDefault />
    </Group>
  );
}

/** The project's lead: whether it runs, its level, and its own dialog for the rest. */
export function LeadRow({ project }: { project: Project }) {
  const lead = useCards()[project.id]?.lead;
  const { agents } = useAppState();
  return (
    <Setting id="project-lead">
      <div className="setting-text">
        <span className="setting-label">
          Lead <LeadStateMark state={leadState(lead, agents)} small />
        </span>
        <span className="setting-hint">
          {lead
            ? "Answers its tasks' questions, up to its level."
            : "One thread that hears of this project's tasks and answers their questions."}
        </span>
      </div>
      <span className="project-inline">
        {lead && (
          <LevelPicker
            id={`proj-lead-level-${project.id}`}
            compact
            level={levelOf(lead)}
            onPick={(level) => {
              setLeadLevel(project.id, lead, level);
              flash(levelFlash(project.name, level));
            }}
          />
        )}
        <button type="button" className="btn btn-sm" onClick={() => openLeadSettings(project.id)}>
          {lead ? "Lead settings…" : "Set one up…"}
        </button>
      </span>
    </Setting>
  );
}

/** Text over several lines, saved when you leave the box. */
export function TextAreaSetting(p: { id: string; value: string; rows: number; placeholder?: string; label?: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(p.value);
  useEffect(() => setText(p.value), [p.value]);
  // Escape puts the text back; the blur it causes mustn't save what was typed.
  const dropped = useRef(false);
  return (
    <textarea
      id={p.id}
      className="task-box setting-textarea"
      rows={p.rows}
      value={text}
      placeholder={p.placeholder}
      aria-label={p.label}
      spellCheck={p.id !== "proj-check-list"}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (!dropped.current && text !== p.value) p.onCommit(text);
        dropped.current = false;
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          dropped.current = true;
          setText(p.value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}
