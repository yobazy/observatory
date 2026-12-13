// The rows of a project's page (ProjectPage.tsx) that follow the app's
// defaults, the defaults page itself, and the lead's row. A value a project
// doesn't set is shown as "Use global (…)", with the default it follows under
// it, as Orca's repository settings show theirs.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// components/settings/repository/worktrees/RepositoryWorktreeDefaultsSection.tsx
// and components/settings/page/setting-ownership.ts
import { useEffect, useRef, useState } from "react";
import { CARE_DEFAULTS, careDefaultLabel, careDefaultOf, type CareDefault } from "../nebula/care";
import { PERMISSION_LABELS, homeCard, isFolderKey, permissionOf, projectCare, projectPermissions, useCards, type PermissionLevel, type ProjectCard } from "../nebula/cards";
import { leadState } from "../nebula/lead";
import { levelOf } from "../nebula/leadLevel";
import { levelFlash, setLeadLevel } from "../nebula/leadRunner";
import { flash, getState, openSettings, setState, sortedProjects, useAppState } from "../nebula/store";
import { ConfirmDialog, type ConfirmDialogSpec } from "./Dialogs";
import { savePrefs } from "../nebula/theme";
import type { Project } from "../nebula/types";
import { LevelPicker } from "./LeadCard";
import { LeadStateMark, openLeadSettings } from "./LeadDialog";
import { PermissionLog } from "./PermissionLog";
import { Group, Setting } from "./SettingsKit";
import { MainSyncDefault } from "./SyncSettings";
import { ProjectsFolderRow } from "./ProjectsFolderSetting";

const LEVELS: PermissionLevel[] = ["ask", "review", "free"];

/** What each permissions level does, in words. */
export const PERMISSION_NOTES: Record<PermissionLevel, string> = {
  ask: "Claude asks before commands and edits, as set in your Claude settings.",
  review:
    "When a Claude thread would ask you, Claude Opus 5.5 decides first: it allows reading, edits in the project, builds and tests, and notes written to Claude's memory, your Obsidian vault, Observatory's settings or the scratchpad. It passes you anything destructive, elsewhere outside the project, touching secrets or changing things online. When it's unsure, slow or fails, you're asked as usual. Each call costs about a cent and takes a few seconds.",
  free: "Claude threads run commands and edit the checkout without asking. Still off limits: ~/Library, your keys and sign-ins, deleting outside the checkout, force-pushing main. Anything else outside the project asks as usual.",
};

const careNote = (c: CareDefault) => CARE_DEFAULTS.find((x) => x.id === c)!.note;

/** A picker whose first choice is the app's default, with that default named
 *  under it and a link to where it's set. */
function InheritPick<T extends string>(p: {
  id: string;
  value: T | undefined;
  global: T;
  choices: { id: T; label: string }[];
  defaultRow: "permissions-default" | "care-default";
  onPick: (v: T | undefined) => void;
}) {
  const label = (v: T) => p.choices.find((c) => c.id === v)?.label ?? v;
  return (
    <span className="inherit-pick">
      <select id={p.id} className="setting-input" value={p.value ?? ""} onChange={(e) => p.onPick((e.target.value || undefined) as T | undefined)}>
        <option value="">Use global ({label(p.global)})</option>
        {p.choices.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
      <span className="inherit-note">
        Global default: {label(p.global)}{" "}
        <button
          type="button"
          className="link-btn"
          onClick={() =>
            p.defaultRow === "care-default"
              ? openSettings({ tab: "Projects", row: "care-default" })
              : openSettings({ tab: "Projects", row: "permissions-default" })
          }
        >
          Change
        </button>
      </span>
    </span>
  );
}

export function PermissionsRow({ card, folder, saved, patch }: { card: ProjectCard; folder: string; saved: ProjectCard | null; patch: (p: Partial<ProjectCard>) => void }) {
  const { prefs } = useAppState();
  const { level, from } = projectPermissions(card, prefs.permissionsDefault);
  const global = projectPermissions(null, prefs.permissionsDefault).level;
  return (
    <Setting id="project-permissions" stack>
      <div className="setting-text">
        <label className="setting-label" htmlFor="proj-perms">
          Permissions
        </label>
        <span className="setting-hint">
          {from === "global" ? `${PERMISSION_LABELS[level]}, from the default. ` : ""}
          {PERMISSION_NOTES[level]}
        </span>
      </div>
      <InheritPick
        id="proj-perms"
        value={permissionOf(card.permissions)}
        global={global}
        choices={LEVELS.map((id) => ({ id, label: PERMISSION_LABELS[id] }))}
        defaultRow="permissions-default"
        onPick={(permissions) => patch({ permissions })}
      />
      {level === "review" && (saved || from === "global") && <PermissionLog root={folder} />}
    </Setting>
  );
}

export function CareRow({ card, patch }: { card: ProjectCard; patch: (p: Partial<ProjectCard>) => void }) {
  const { prefs } = useAppState();
  const { level, from } = projectCare(card, prefs.careDefault);
  const global = projectCare(null, prefs.careDefault).level;
  return (
    <Setting id="project-care" stack>
      <div className="setting-text">
        <label className="setting-label" htmlFor="proj-care">
          Care
        </label>
        <span className="setting-hint">
          For threads that don't pick their own (New task, or a thread's menu). {from === "global" ? `${careDefaultLabel(level)}, from the default: ` : ""}
          {careNote(level)}
        </span>
      </div>
      <InheritPick
        id="proj-care"
        value={careDefaultOf(card.care)}
        global={global}
        choices={CARE_DEFAULTS.map((c) => ({ id: c.id, label: c.label }))}
        defaultRow="care-default"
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
  if (!own.length) return <span className="inherit-note">Every project follows it.</span>;
  return (
    <span className="inherit-note">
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
export function ProjectDefaults() {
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
      .filter((p) => !permissionOf(cards[p.id]?.permissions))
      .map((p) => p.name);
    // Home's plain folder follows the default too (permissions.ts).
    const home = homeCard(cards);
    if (home && isFolderKey(home.key) && !permissionOf(home.card.permissions)) following.push("Home's folder");
    setConfirm({
      kind: "confirm",
      title: "Let projects run free?",
      message: following.length
        ? `Claude threads in ${following.join(", ")} would run commands and edit their checkouts without asking. A project can keep Ask me on its own page.`
        : "Every project picks its own today, so nothing changes until one is set to follow the default.",
      confirm: "Run free",
      onConfirm: async () => setPerms("free"),
    });
  };
  return (
    <Group title="Defaults for every project" note="a project can set its own on its page">
      {confirm && <ConfirmDialog d={confirm} onClose={() => setConfirm(null)} />}
      <ProjectsFolderRow />
      <Setting id="permissions-default" stack>
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-perms-default">
            Permissions
          </label>
          <span className="setting-hint">{PERMISSION_NOTES[perms]}</span>
        </div>
        <span className="inherit-pick">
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
          <OwnValues of={(c) => (permissionOf(c.permissions) ? PERMISSION_LABELS[c.permissions!] : null)} />
        </span>
      </Setting>
      <Setting id="care-default" stack>
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-care-default">
            Care
          </label>
          <span className="setting-hint">
            For a thread when neither it nor its project picks one. {careNote(care)}
            {care === "careful" && " A project with its checks turned off keeps them off."}
          </span>
        </div>
        <span className="inherit-pick">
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
          <OwnValues of={(c) => (careDefaultOf(c.care) ? careDefaultLabel(c.care!) : null)} />
        </span>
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
            ? "Hears of this project's tasks and answers their questions, up to its level."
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
