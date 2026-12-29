// The desktop app's look: a theme (palettes.ts, shared with the iPhone app)
// picks the surfaces, text and its own accent; a desktop-only mode picks its
// shade; and nebula's shared `theme` setting can swap the accent (the same
// ten names the TUI cycles, so changing it in either app changes both).
import type { AgentKind } from "./types";
import { notePrefsIn } from "./landed";
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { zoomOf, type AppSize } from "./appSize";
import { setAppZoom } from "./appZoom";
import { isPreview } from "./client";
import { WINDOW_LABEL } from "./ownThread";
import { keysOf, prefsWrite, saveFailedNotice } from "./prefsWrite";
import { loadSettings } from "./settings";
import { flash, getState, setState, subscribe } from "./store";
import { DEFAULT_LOOK, lookOf, paletteOf, type Palette } from "./palettes";
import { followClock } from "./sky";
import type { FolderPrefs } from "./folders";
import type { ProjectIconChoice } from "./projectIcons";
import type { PriorityPrefs } from "./priority";
import type { StatusBarPrefs } from "./statusBar";
import type { CareDefault, CarePrefs } from "./care";
import type { PermissionLevel } from "./cards";
import type { ContinuePrefs } from "./continuation";
import type { Idea } from "./ideaList";
import type { Rice } from "./rice";
import type { TermFontPrefs } from "./termfont";
import type { ThreadTagRecord } from "./threadtags";
import type { MachinePrefs } from "./machines";
import type { RunOnPrefs } from "./runOn";
import type { QuickPrefs } from "./quickCommands";
import type { QuickEntryPrefs } from "./quickEntry";
import type { IntentModelPrefs } from "./intentModel";
import type { NotePrefs } from "./branchNotes";
import type { HiddenPrefs } from "./hiddenProjects";
import type { PushPrefKeys } from "./pushPrefs";
import type { ReadDetail } from "./readDetail";
import type { WorkspacePrefs } from "./workspaces";

export type Mode = "system" | "dark" | "black" | "light";
export const MODES: { id: Mode; label: string }[] = [
  { id: "system", label: "System" },
  { id: "dark", label: "Dark" },
  { id: "black", label: "Black" },
  { id: "light", label: "Light" },
];

/** Each TUI theme's accent (its xterm-256 color), and a deeper step of the
 *  same hue that holds contrast on the light surfaces. `default` keeps the
 *  desktop app's own coral rather than the TUI's ANSI cyan. */
export const ACCENTS: Record<string, { dark: string; light: string }> = {
  default: { dark: "#f0a28b", light: "#b5482c" },
  ocean: { dark: "#00afff", light: "#0077b3" },
  forest: { dark: "#87d787", light: "#2f8a3a" },
  rose: { dark: "#ff87af", light: "#c2386b" },
  amber: { dark: "#ffaf00", light: "#a86a00" },
  lavender: { dark: "#afafff", light: "#5b5bd6" },
  coral: { dark: "#ff875f", light: "#c0461f" },
  slate: { dark: "#87afd7", light: "#3f6f9e" },
  sand: { dark: "#d7af87", light: "#8c6239" },
  mono: { dark: "#e6e9f2", light: "#2a2f3a" },
};

/** The terminal's face, size and line spacing come from `TermFontPrefs`
 *  (termfont.ts). */
/** The other machines, and this one's name, live in `MachinePrefs`
 *  (machines.ts); where new tasks run, in `RunOnPrefs` (runOn.ts). */
export interface DesktopPrefs
  extends TermFontPrefs,
    FolderPrefs,
    PriorityPrefs,
    StatusBarPrefs,
    CarePrefs,
    ContinuePrefs,
    MachinePrefs,
    RunOnPrefs,
    QuickPrefs,
    QuickEntryPrefs,
    IntentModelPrefs,
    NotePrefs,
    HiddenPrefs,
    WorkspacePrefs,
    PushPrefKeys {
  mode?: Mode;
  /** The theme, a palettes.ts LOOKS id; Night watch when unset. */
  look?: string;
  /** The pet in the corner (`CornerPet.tsx`) and the Read view's cat; on unless turned off. */
  pet?: boolean;
  /** Closing the window keeps the app in the menu bar (desktop.ts); on
   *  unless turned off. */
  keepInMenuBar?: boolean;
  /** The system-wide quick-capture hotkey, in the global-shortcut plugin's
   *  syntax, or "off". Unset is QUICK_CAPTURE_DEFAULT. */
  quickCapture?: string;
  /** Chimes for finished turns and questions (delight.ts); on unless off. */
  sounds?: boolean;
  /** A thread that finishes while the app is in the background sounds like
   *  sand settling instead of the chime (delight.ts); off unless turned on. */
  sandSound?: boolean;
  /** 0 to 1; 0.5 when unset. */
  soundVolume?: number;
  /** Quiet hours, what pushes at once, check-ins and the morning brief
   *  live in `PushPrefKeys` (pushPrefs.ts, S98). */
  /** Spend you'd like to stay under, in API-equivalent dollars (budget.ts). */
  dailyBudget?: number;
  weeklyBudget?: number;
  /** You've been told that they count every machine (budget.ts). */
  budgetsCountMachines?: boolean;
  /** The editor a band's Open in editor uses: an app name from list_editors. */
  editor?: string;
  /** Icons picked for projects, by repo path (`icons.ts`). */
  projectIcons?: Record<string, ProjectIconChoice>;
  /** Colors picked for projects, by repo path: a PROJECT_COLORS name. */
  projectColors?: Record<string, string>;
  /** Projects in the order dragged into, by repo path (`organize.ts`);
   *  any not listed follow in the daemon's order. */
  projectOrder?: string[];
  /** Where a preview opens: unset puts desktop pictures beside the thread and other files over it. */
  previewPlacement?: "over" | "beside";
  /** How big the whole app is drawn (appSize.ts); medium when unset. */
  appSize?: AppSize;
  /** The Read view's text size; medium when unset. */
  readerText?: "small" | "large";
  /** The Read view's column: a reading width when unset, or the pane's. */
  readerWidth?: "wide";
  /** The Read view as a chat (S101): your messages as bubbles in the
   *  project's colour, times as dividers. On unless off. */
  chatBubbles?: boolean;
  /** How much of the work the Read view shows (S137, readDetail.ts);
   *  Normal when unset. */
  readDetail?: ReadDetail;
  /** A thread's own level, set from its band's ⋯, by agent id. */
  threadReadDetail?: Record<string, ReadDetail>;
  /** Under each thread's row in the sidebar, the newest pictures it made
   *  (S127, RowMade.tsx); on unless off. */
  madeUnderRows?: boolean;
  /** A decision's recommended option starts picked, so Confirm is on at
   *  once (S124). Off unless on. */
  preselectRecommended?: boolean;
  /** Another thread's prompt shows over the one you're in (S208); on unless off. */
  waitingPanel?: boolean;
  /** Where Save as note writes a reply (notes.rs), such as an Obsidian vault. */
  notesFolder?: string;
  /** Where Add a project clones and creates new projects (S88); unset, ~/Programming or home. */
  projectsFolder?: string;
  /** Hovering a path in a terminal shows its preview card; on unless off. */
  previewOnHover?: boolean;
  /** Files an agent shows with `nebula open` open in the preview; on unless off. */
  previewShownFiles?: boolean;
  /** Dev servers open in the app's own browser, in the preview; on unless
   *  off, when they open in the system browser. */
  devServersInApp?: boolean;
  /** Other web links open there too, instead of in the system browser; off unless on. */
  webLinksInApp?: boolean;
  /** Tasks pinned to the top of their branch, in order, by worktree id. */
  pinnedTasks?: Record<string, string[]>;
  /** Colors picked for tasks, by agent id: a PROJECT_COLORS name. */
  taskColors?: Record<string, string>;
  /** Each project's tags for its threads, by repo path, in the order added
   *  (threadtags.ts). Not the sidebar's `projectTags`, which tag projects. */
  threadTagLists?: Record<string, string[]>;
  /** The tags each thread carries, and who set them, by agent id. */
  threadTags?: Record<string, ThreadTagRecord>;
  /** Colors picked for a project's thread tags, by repo path, then tag:
   *  a PROJECT_COLORS name. */
  threadTagColors?: Record<string, Record<string, string>>;
  /** Threads marked as the ones you're still working on, by agent id: when
   *  they were marked (ms). Highlighted in the task list until cleared. */
  activeThreads?: Record<string, number>;
  /** Tasks marked to come back to, by agent id: when they were marked (ms). */
  followUps?: Record<string, number>;
  /** Which end of the Follow up list comes first; newest when unset, since
   *  nearly every flag is the app's own and the latest are still in mind. */
  followUpOrder?: "newest" | "oldest";
  /** Ideas not started yet, newest first (ideas.ts). */
  ideas?: Idea[];
  /** Each project's RICE Reach, by repo path, which its ideas inherit (rice.ts). */
  projectReach?: Record<string, number>;
  /** RICE scores of threads in motion that didn't come from an idea, by
   *  agent id (riceMotion.ts, S112). Effort is what's left of your time on it.
   *  Dropped once the thread is archived or gone (prune.ts). */
  threadRice?: Record<string, Rice>;
  /** Which of those the app flagged itself, when a turn ended while you
   *  weren't looking (followupRules.ts); they clear once you act. */
  autoFollowUps?: Record<string, true>;
  /** The agent CLI Dispatch routes a list with, headless (router.rs);
   *  `claude -p --no-session-persistence --tools ""` when unset. */
  routerCommand?: string;
  /** The agent CLI the tagging prompt runs through, headless (tagging.ts,
   *  router.rs). No default: tagging is off until it's set. */
  tagCommand?: string;
  /** The command tagging had when it was switched off, for switching it back on. */
  tagCommandKept?: string;
  /** Next-prompt suggestions in the Read view; on unless false (2026-12-21, as Orca has them). */
  suggestNext?: boolean;
  /** A command that suggests them for every thread; unset is each thread's
   *  own agent, "off" is off (nextprompts.ts). */
  suggestCommand?: string;
  /** The triage queue's model pass (triage.ts); off unless true, since each
   *  pass over changed threads is a model call. */
  triageOn?: boolean;
  /** The agent CLI triage runs through, headless (router.rs); unset is a
   *  cheap model (DEFAULT_TRIAGE_COMMAND). */
  triageCommand?: string;
  /** Days a thread sits unchanged before it's labelled stale; 3 when unset. */
  triageStaleDays?: number;
  /** Dollars one session may spend before the queue flags it stuck, at 85%
   *  (stuck.ts); $10 when unset. A Dispatch task can set its own. */
  taskBudget?: number;
  /** The check before "done" (review.ts): a finished turn's changes are
   *  checked by a read-only reviewer; off unless true, since each review is
   *  a model call and runs the project's checks. */
  reviewOn?: boolean;
  /** The reviewer CLI, run headless in the checkout (review.rs); unset is
   *  Claude in plan mode (DEFAULT_REVIEW_COMMAND). */
  reviewCommand?: string;
  /** How threads in a project without a level of its own get their tool
   *  calls approved (cards.ts projectPermissions); Ask when unset. */
  permissionsDefault?: PermissionLevel;
  /** The care a thread gets when neither it nor its project has a level
   *  (care.ts effectiveCare); Standard when unset. */
  careDefault?: CareDefault;
  /** Sessions working at once, however they were started; Dispatch's tasks
   *  and New task's queue wait past it (batch.ts); 4 when unset. */
  dispatchCap?: number;
  /** Archive a finished thread whose last reply said ✅ Safe to close once
   *  it has sat a day (autoclose.ts); on unless turned off. */
  autoCloseSafe?: boolean;
  /** Park threads idle past `parkDays` in Ideas, their sessions archived
   *  (park.ts); off unless true. */
  parkOn?: boolean;
  /** Days a thread sits unchanged before it's parked; 3 when unset. */
  parkDays?: number;
  /** You OK'd the first list of threads to park: later ones park on their own. */
  parkConfirmed?: boolean;
  /** Threads kept out of parking (unticked, resumed, undone), by agent id:
   *  their last change then. A newer change lets them park again. */
  parkKeep?: Record<string, number>;
  /** The top lead (leadAsk.ts): one thread over every project that
   *  answers other threads' questions and passes one about a project to its
   *  lead. Off unless started from Settings; `path` is the folder it runs in. */
  topLead?: TopLead;
  /** Note what you do in the app to a file on this Mac (uselog.ts); off unless on. */
  keepUseLog?: boolean;
  /** You answered whether to index your conversations (convoIndex.ts): the
   *  offer doesn't come back. Each machine keeps whether it does. */
  searchIndexAsked?: boolean;
  /** Note how the app is used, without content, for pc's Metrics view and
   *  report (S79, metricsDesktop.ts); on unless turned off. */
  keepMetrics?: boolean;
  /** Which of `machines` the metrics go to; unset is the first, "" this
   *  machine only. */
  metricsTo?: string;
  /** Pre-accept an agent CLI's "trust this folder?" prompt in worktrees the
   *  app creates (launch.ts, trust.rs); off unless true, since it writes to
   *  the CLI's own config (Claude Code's ~/.claude.json). */
  trustPreflight?: boolean;
  /** Threads start other agents and trade mail with them (`observatory
   *  team`, src-tauri/src/team/); off unless true, since it types into idle
   *  threads and puts a skill in the CLIs' own folders. */
  agentTeams?: boolean;
  /** Observatory's extra Claude Code hooks for status (status_hooks.rs):
   *  failed turns, failed tool calls, MCP questions, session ends; on unless
   *  turned off. */
  statusHooks?: boolean;
  /** Check the agent CLIs for updates after launch and daily (agentCli.ts);
   *  on unless turned off. */
  agentCliCheck?: boolean;
  /** The agent CLI that drafts commit messages and PRs, headless and
   *  read-only (drafting.rs); unset is Claude with read-only tools. */
  draftCommand?: string;
  /** Label prefixes of the launchd agents the Automations view lists
   *  (automations.ts); unset is every prefix not from Apple, Google, Adobe or Valve. */
  automationLabels?: string[];
}

export interface TopLead {
  agentId: string;
  kind?: AgentKind;
  model: string;
  effort?: string;
  notes: string;
  path?: string;
  /** Its pixel-pets animal (S27, leadChat.ts); unset is the jaguar. */
  pet?: { kind: string; coat: string };
}

export type { ProjectIconChoice };

export async function loadPrefs(): Promise<DesktopPrefs> {
  if (isPreview()) {
    try {
      return JSON.parse(localStorage.getItem("observatory.prefs") ?? "{}");
    } catch {
      return {};
    }
  }
  return invoke<DesktopPrefs>("read_desktop_prefs").catch(() => ({}));
}

let savedAt = 0;
/** When a failed save was last said (prefsWrite.ts saveFailedNotice). */
let failedAt = -Infinity;
/** A change that failed to save was dropped when the file was read again. */
let putBack = false;
/** The file's prefs are in the store: before that, what's there says nothing
 *  about what the file holds. */
let fileRead = false;
/** Keys whose write failed: the store has them and the file doesn't. */
const unsaved = new Set<string>();

/** Put what the file holds in the store. */
function takePrefs(prefs: DesktopPrefs) {
  fileRead = true;
  // What didn't reach the file goes back to what the file holds.
  if (unsaved.size) putBack = true;
  unsaved.clear();
  setState({ prefs });
}

/** Read the prefs again when the window comes to the front: the phone may
 *  have changed some on this machine meanwhile (S95). Not just after a save
 *  here, whose write may not have landed yet. */
function reloadPrefs() {
  if (isPreview() || Date.now() - savedAt < 3_000) return;
  void loadPrefs().then((prefs) => Date.now() - savedAt >= 3_000 && takePrefs(prefs));
}

/** Another window saved some: read them, once this one's own save has landed. */
function reloadSoon() {
  const left = savedAt + 3_000 - Date.now();
  if (left > 0) setTimeout(reloadSoon, left);
  else reloadPrefs();
}

/** Save the prefs: the keys that changed since the last ones (prefsWrite.ts).
 *  desktop.json keeps any key not sent (one this build doesn't know, or that
 *  the phone or another copy of the app changed since); a key cleared here,
 *  set to undefined or left out where the last prefs had it, is named so it goes. */
export async function savePrefs(prefs: DesktopPrefs): Promise<void> {
  savedAt = Date.now();
  const write = prefsWrite(fileRead ? (getState().prefs as Record<string, unknown>) : null, prefs as Record<string, unknown>, unsaved);
  setState({ prefs });
  if (isPreview()) {
    try {
      localStorage.setItem("observatory.prefs", JSON.stringify(prefs));
    } catch {
      // The preview forgets; the app itself writes desktop.json.
    }
    return;
  }
  const keys = keysOf(write);
  if (!keys.length) return;
  try {
    await invoke("write_desktop_prefs", { ...write });
    keys.forEach((k) => unsaved.delete(k));
    void emit("prefs://saved", WINDOW_LABEL).catch(() => {});
  } catch (e) {
    keys.forEach((k) => unsaved.add(k));
    putBack = false;
    // Settings' rows don't wait for the write (a switch flips at once), so say it
    // here, while Settings is what you're looking at: the app saves prefs of its
    // own too, and those say what they need to themselves.
    const notice = getState().view === "settings" ? saveFailedNotice(e, failedAt, Date.now()) : null;
    if (notice) {
      failedAt = Date.now();
      // Again with what's here now: the keys that didn't land go with it.
      flash(notice, 8000, {
        label: "Retry",
        run: () => {
          // A retry that fails says so too, however soon.
          failedAt = -Infinity;
          // Nothing left to send: a later save took it along, or the file was
          // read again meanwhile (reloadPrefs) and the change went with that.
          if (!unsaved.size) return flash(putBack ? "That change went back to what was saved. Make it again." : "Saved.", putBack ? 6000 : undefined);
          void savePrefs(getState().prefs).then(
            () => flash("Saved."),
            () => {},
          );
        },
      });
    }
    throw e;
  }
}

const media = () => window.matchMedia("(prefers-color-scheme: light)");

/** The surfaces actually in use: `system` resolved against the OS. */
export function resolvedMode(mode: Mode | undefined): Exclude<Mode, "system"> {
  if (!mode || mode === "system") return media().matches ? "light" : "dark";
  return mode;
}

/** The surfaces and text a theme other than Night watch sets on the
 *  document; Night watch's are styles.css's own. */
const PALETTE_VARS: [keyof Palette, string][] = [
  ["night", "--night"],
  ["panel", "--panel"],
  ["raised", "--raised"],
  ["line", "--line"],
  ["term", "--term"],
  ["bubble", "--bubble"],
  ["text", "--text"],
  ["muted", "--muted"],
  ["faint", "--faint"],
];

let stopSky: (() => void) | null = null;

function apply() {
  const { prefs, theme } = getState();
  const mode = resolvedMode(prefs.mode);
  const look = lookOf(prefs.look);
  const own = look.id !== DEFAULT_LOOK;
  const palette = paletteOf(look.id, mode);
  const accentName = themeName(theme);
  const root = document.documentElement;
  root.dataset.mode = mode;
  root.dataset.look = look.id;
  root.dataset.accent = accentName;
  // Night watch's night blue follows the clock in its dark shade (sky.ts).
  // Stopped before a theme's own surfaces go on, since stopping clears them,
  // and started after Night watch's are cleared, so its colors stay.
  const sky = mode === "dark" && !own;
  if (!sky && stopSky) {
    stopSky();
    stopSky = null;
  }
  for (const [key, name] of PALETTE_VARS) {
    if (own) root.style.setProperty(name, palette[key]);
    else if (!stopSky) root.style.removeProperty(name);
  }
  if (sky && !stopSky) stopSky = followClock();
  const accent = accentName === "default" ? palette.accent : ACCENTS[accentName][mode === "light" ? "light" : "dark"];
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--accent-ink", mode === "light" ? "#ffffff" : own ? palette.panel : "#121726");
  root.style.colorScheme = mode === "light" ? "light" : "dark";
  if (getState().mode !== mode) setState({ mode });
}

/** The app's size on this window; Quick entry's box is a fixed size, so it keeps its own. */
function applySize() {
  if (new URLSearchParams(location.search).get("view") !== "quick") void setAppZoom(zoomOf(getState().prefs));
}

/** The shared accent lives in nebula's settings, which the TUI may change. */
async function loadTheme() {
  setState({ theme: themeName((await loadSettings().catch(() => ({}) as Record<string, unknown>)).theme) });
}

/** A stored theme as the TUI reads it (`Theme::by_name`): trimmed, any case,
 *  anything unknown the default. */
export function themeName(t: unknown): string {
  const name = typeof t === "string" ? t.trim().toLowerCase() : "";
  return Object.prototype.hasOwnProperty.call(ACCENTS, name) ? name : "default";
}

/** Mount once: loads the prefs and keeps the document's look in step with
 *  them, the shared theme, and the OS appearance. */
export function useTheme() {
  useEffect(() => {
    void loadPrefs().then((prefs) => (notePrefsIn(), takePrefs(prefs)));
    void loadTheme();
    const onFocus = () => {
      void loadTheme();
      reloadPrefs();
    };
    window.addEventListener("focus", onFocus);
    let last = "";
    const offStore = subscribe(() => {
      const { prefs, theme } = getState();
      const key = `${prefs.mode}|${prefs.look}|${theme}`;
      if (key !== last) {
        last = key;
        apply();
      }
      applySize();
    });
    apply();
    applySize();
    const others = isPreview() ? null : listen<string>("prefs://saved", (e) => e.payload !== WINDOW_LABEL && reloadSoon());
    const m = media();
    const onOs = () => apply();
    m.addEventListener("change", onOs);
    return () => {
      offStore();
      void others?.then((off) => off());
      window.removeEventListener("focus", onFocus);
      m.removeEventListener("change", onOs);
    };
  }, []);
}
