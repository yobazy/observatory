// Marked moments: ⇧⌘M when you notice something saves what the app was doing
// (the last minute of the usage log's events, the state on screen, and a
// picture) to a folder on this Mac (moments.rs) and copies its path, so you
// can paste it to whoever looks into it instead of describing it. A small
// card in the corner takes a note; its picture opens to box what you mean on
// (MomentMarks.tsx).
import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { flash, getState, type State } from "./store.ts";
import { windowText } from "./momentText.ts";
import { MOMENTS_LANE } from "./newTask.ts";
import { clip, recentEvents, type UseEvent } from "./uselog.ts";
import { shownMode } from "./pane.ts";
import type { Picked } from "./startModel.ts";
import { isGeminiAgent, transcriptKind } from "./gemini.ts";
import type { AgentKind, AgentPreset } from "./types";
import type { Transcript } from "./transcript.ts";
import { NEEDS_YOU_REASONS } from "./needsYouWhy.ts";
import { boxOf, type Shape } from "./markup.ts";

export interface Moment {
  t: string;
  version?: string;
  note: string | null;
  state: ReturnType<typeof snapshot>;
  /** Where the pointer was, in window pixels, and what it was over. */
  pointer: Pointer | null;
  /** The window's own text, open dialogs first (momentText.ts): it says what
   *  was there even when the picture doesn't. */
  text: string;
  events: UseEvent[];
}

export interface Pointer {
  x: number;
  y: number;
  window: { w: number; h: number };
  on: string;
}

let at: { x: number; y: number } | null = null;

/** An element as an agent can find it again: its tag and classes, then what
 *  it's called or says. */
export function describe(el: Pick<Element, "tagName" | "getAttribute" | "textContent">): string {
  const classes = (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 3);
  const says = clip(el.getAttribute("aria-label") || el.textContent || "");
  return [el.tagName.toLowerCase(), ...classes].join(".") + (says ? ` "${says}"` : "");
}

function pointer(): Pointer | null {
  const el = at && document.elementFromPoint(at.x, at.y);
  return at && el ? { ...at, window: { w: window.innerWidth, h: window.innerHeight }, on: describe(el) } : null;
}

const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** What was on screen: enough to find your way back to it, no file contents. */
export function snapshot(s: State) {
  const sel = s.selectedSession;
  const agent = sel && "Agent" in sel ? s.agents[sel.Agent] : undefined;
  const terminal = sel && "Terminal" in sel ? s.terminals[sel.Terminal] : undefined;
  const wt = agent ? s.worktrees[agent.worktree_id] : undefined;
  const statuses: Record<string, number> = {};
  for (const a of Object.values(s.agents)) if (!a.archived) statuses[a.status] = (statuses[a.status] ?? 0) + 1;
  return {
    view: s.view,
    link: s.link.state === "disconnected" ? { state: s.link.state, reason: s.link.reason } : { state: s.link.state },
    loaded: s.loaded,
    project: s.selectedProject ? (s.projects[s.selectedProject]?.name ?? s.selectedProject) : null,
    session: agent
      ? { kind: "agent", id: agent.id, name: agent.name, harness: agent.kind, status: agent.status, branch: wt?.branch ?? null }
      : terminal
        ? { kind: "terminal", id: terminal.id }
        : null,
    pane: shownMode(),
    preview: s.preview ? s.preview.files.map((f) => base(f.path)) : null,
    notice: s.notice,
    agents: statuses,
    mode: s.mode,
  };
}

export type MarkState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; dir: string; noScreenshot: string | null; design?: boolean }
  | { kind: "error"; message: string };

let mark: MarkState = { kind: "idle" };
const listeners = new Set<() => void>();
function setMark(next: MarkState) {
  mark = next;
  listeners.forEach((l) => l());
}

export function useMark(): MarkState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => mark,
  );
}

let version: string | undefined;

/** The browser preview has no app behind it: saving is pretended. */
const inApp = () => "__TAURI_INTERNALS__" in globalThis;

/** How many of the open thread's last entries a moment keeps. */
const THREAD_ENTRIES = 12;

/** The open thread's last few entries, for a replay to show again. None
 *  when no thread with a log is open. */
async function openThread(s: State): Promise<Transcript | null> {
  const sel = s.selectedSession;
  const agent = sel && "Agent" in sel ? s.agents[sel.Agent] : undefined;
  if (!agent?.session_id || (agent.kind !== "claude" && agent.kind !== "codex" && !isGeminiAgent(agent))) return null;
  const t = await invoke<Transcript | null>("thread_transcript", { session: agent.session_id, from: null, kind: transcriptKind(agent) }).catch(() => null);
  return t && t.entries.length ? { entries: t.entries.slice(-THREAD_ENTRIES), dropped: 0 } : null;
}

/** Save what's on screen now, screenshot included, without asking for a
 *  note: the reader's "Point at this" uses it for the reply you mean. */
export async function saveMoment(): Promise<{ dir: string; noScreenshot: string | null }> {
  const now = new Date();
  version ??= await import("@tauri-apps/api/app").then((m) => m.getVersion()).catch(() => undefined);
  const s = getState();
  const moment: Moment = { t: now.toISOString(), version, note: null, state: snapshot(s), pointer: pointer(), text: windowText(), events: recentEvents(now.getTime()) };
  return inApp()
    ? await invoke<{ dir: string; noScreenshot: string | null }>("save_moment", { stamp: moment.t, moment, thread: await openThread(s) })
    : { dir: `~/Library/Application Support/dev.bazil.observatory/moments/${moment.t}`, noScreenshot: null };
}

/** Save this moment, before anything else shows, so the screenshot is of
 *  what you saw. */
export async function markMoment(design = false) {
  if (mark.kind === "saving") return;
  // Marking another while the last one's card is up keeps what you'd typed
  // and boxed on it.
  const before = mark;
  const draft = before.kind === "saved" ? cardDraft?.() : undefined;
  setMark({ kind: "saving" });
  if (before.kind === "saved" && draft) void annotate(before.dir, draft.note, draft.marks).catch(() => {});
  try {
    const saved = await saveMoment();
    setMark({ kind: "saved", dir: saved.dir, noScreenshot: saved.noScreenshot, design });
  } catch (e) {
    setMark({ kind: "error", message: e instanceof Error ? e.message : String(e) });
  }
}

/** Where focus goes back to once the card closes: what had it when the card
 *  opened. Nothing has it (the page itself) when a second moment is marked
 *  with the first one's card up, so what the first found is kept. */
export function focusBack<T>(was: T | null, o: { page: T; inCard: boolean; kept: T | null }): T | null {
  return !was || was === o.page || o.inCard ? o.kept : was;
}

let cardDraft: (() => { note: string; marks?: MomentMarks }) | null = null;

/** The card tells what's on it so far, for markMoment to keep. */
export function tellDraft(draft: typeof cardDraft) {
  cardDraft = draft;
}

export type MomentBox = Extract<Shape, { kind: "box" }>;

/** The boxes you drew on a moment's screenshot, and the copy of it with
 *  them drawn in (a PNG data URL), for marked.png. */
export interface MomentMarks {
  boxes: MomentBox[];
  png: string | null;
}

/** Boxes as moment.json keeps them: whole pixels of the screenshot. */
export function marksOf(boxes: MomentBox[]): { x: number; y: number; w: number; h: number }[] {
  return boxes.map((b) => {
    const r = boxOf(b.from, b.to);
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
  });
}

const drew = (marks?: MomentMarks) => !!marks?.png && marks.boxes.length > 0;

/** Write the note and the boxes into the saved moment, when there are any. */
async function annotate(dir: string, note: string, marks?: MomentMarks) {
  if ((!note.trim() && !drew(marks)) || !inApp()) return;
  await invoke("annotate_moment", {
    dir,
    note: note.trim() || null,
    marks: drew(marks) ? marksOf(marks!.boxes) : null,
    marked: drew(marks) ? marks!.png : null,
  });
}

/** Add what you noticed, and what you boxed, to the moment just saved,
 *  then put it away. */
export async function noteMoment(note: string, marks?: MomentMarks) {
  const m = mark;
  setMark({ kind: "idle" });
  if (m.kind !== "saved") return;
  await annotate(m.dir, note, marks).catch((e) => flash(`Couldn't add that to the moment: ${e instanceof Error ? e.message : String(e)}`, 6000));
}

/** The moment's screenshot, as a URL an <img> can load; null without one.
 *  The browser preview has none. */
export async function momentShot(dir: string): Promise<string | null> {
  if (!inApp()) return null;
  const png = await invoke<ArrayBuffer>("moment_screenshot", { dir }).catch(() => null);
  return png ? URL.createObjectURL(new Blob([png], { type: "image/png" })) : null;
}

/** The branch a moment's task works on, named after the moment's folder so
 *  two moments started at once never share a worktree. */
export function momentBranch(dir: string): string {
  const stamp = (dir.split("/").filter(Boolean).pop() ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `moment-${stamp || Date.now()}`;
}

/** The prompt for a task started from a moment: what you noticed, where the
 *  moment is so the agent can see it too, and how far to take it: its own
 *  worktree, a PR, and a second agent that reviews and merges that PR. Other
 *  moments' tasks may be running beside it, so it checks for a PR already
 *  covering the same thing, and the reviewer brings the PR up to date with
 *  whatever merged first. */
export function momentPrompt(dir: string, note: string, boxed = false, machine: string | null = null, pictured = true): string {
  const branch = momentBranch(dir);
  const look = boxed
    ? "look at marked.png, where I boxed what I mean (screenshot.png is the same without the boxes; moment.json's marks has them in its pixels),"
    : pictured
      ? "look at screenshot.png"
      : "go by its text (there's no screenshot: noScreenshot says why)";
  return [
    note.trim() || (boxed ? "Look into what I boxed in Observatory." : "Look into what I marked in Observatory."),
    // Its name comes before its path: a launch cut short is found again by
    // how its prompt starts (batch.ts reconcile), and paths start alike.
    `I marked this moment, ${base(dir.replace(/\/+$/, ""))}, in Observatory${machine ? ` on my Mac, and it was copied here to ${machine}` : ""}: ${dir}\nRead its moment.json (the last minute of what I did, what was on screen with the window's text, what my pointer was on, and my note) and ${look} before you start.`,
    "Other agents may be working on other moments at the same time, in this project. If it needs a change, take it all the way:\n" +
      "1. Check `gh pr list` first. If an open PR already covers this, add what you found to it as a comment and stop there.\n" +
      `2. Before you edit anything, run \`git fetch origin\` and then \`nebula worktree ${branch} --base origin/<default branch>\` to move into your own worktree. Use that exact name, since it's unique to this moment. Other sessions share this checkout, so don't switch its branch.\n` +
      `3. If the project has \`scripts/drive\` (Observatory does), see it yourself rather than asking me: \`scripts/drive replay ${dir}\` puts this moment back on screen in the sandbox app, and \`scripts/drive run -\` takes a whole list of steps on stdin, one per line (\`click …\`, \`wait …\`, \`shot before\`, \`shot after\`), in one call. ${machine ? `You're on ${machine}, so run \`scripts/sandbox.sh up\` and \`scripts/drive …\` here.` : "Use the always-on PC when \`ssh pc\` answers: push your branch, then \`scripts/pc up\` and \`scripts/pc drive …\`."} Use the Mac (\`scripts/sandbox.sh up\`, then \`scripts/drive …\`) for video or anything only macOS does. Reproduce it before you change anything, check the fix the same way, and put the before and after screenshots in the PR.\n` +
      "4. Make the change, run the checks this project's CLAUDE.md or README asks for, and commit.\n" +
      "5. Push the branch and open a PR.\n" +
      '6. Hand the review to a separate agent: `nebula spawn "Review PR #<number> (<url>) as a fresh reviewer: read the diff, look for correctness bugs and breaks in this project\'s rules. Other PRs may have merged since it was opened: if it is behind or conflicts, merge the default branch into it (not a rebase, so a plain push works), resolve the conflicts and push. Then run its checks. If it holds up, merge it with gh pr merge. If not, or the conflicts are not clear-cut, leave a PR comment that opens with the line Review: FAIL, saying what is wrong, and don\'t merge. If anything needs me, say after a dash why only I can do each item."`\n' +
      "If it turns out no change is needed, say what you found instead.",
    NEEDS_YOU_REASONS,
  ].join("\n\n");
}

const PROJECT_KEY = "observatory.momentProject";

/** The project a moment's task goes to: the one you sent the last one to,
 *  since moments are mostly about one app, else the one you're in. */
export function momentProject(s: State): string | null {
  let last: string | null = null;
  try {
    last = localStorage.getItem(PROJECT_KEY);
  } catch {
    // No storage: fall back to where you are.
  }
  if (last && s.projects[last]) return last;
  return s.selectedProject && s.projects[s.selectedProject] ? s.selectedProject : null;
}

/** A copy of the moment's folder on `machine`, where `projectId` (that
 *  machine's project) is: its files go over that machine's connection
 *  (moments.rs `receive_moment`), and the copy's path comes back. */
async function sendMoment(dir: string, machine: string, projectId: string): Promise<string> {
  try {
    const bundle = await invoke<{ name: string; files: Record<string, string> }>("moment_bundle", { dir });
    // `project` names the machine it goes to (remoteRoute.ts).
    return await invoke<string>("receive_moment", { project: projectId, name: bundle.name, files: bundle.files });
  } catch (e) {
    throw new Error(`couldn't copy the moment to ${machine}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Where a moment's task runs: another machine, and the project there
 *  (the listed one's twin). Unset, this Mac and the listed project. */
export interface MomentRun {
  machine: string | null;
  projectId: string;
  /** The workspace there its thread joins. */
  workspaceId?: string;
}

/** The agent picked for a moment's task, and its model and effort. Unset,
 *  Settings' as the task starts. */
export type MomentAgent = Picked & { kind: AgentKind; preset?: AgentPreset };

/** Queue a task on the moment just saved, in `projectId`'s main checkout
 *  (or on `run`'s machine, with the moment copied there), without leaving
 *  what you're looking at. It goes through Dispatch's line like any other
 *  task, so marking a lot doesn't start them all at once (MOMENTS_CAP). */
export async function taskMoment(projectId: string, note: string, marks?: MomentMarks, run?: MomentRun, on?: MomentAgent) {
  const m = mark;
  if (m.kind !== "saved") return;
  setMark({ kind: "idle" });
  try {
    localStorage.setItem(PROJECT_KEY, projectId);
  } catch {
    // Not remembered next time; that's all.
  }
  const s = getState();
  const project = s.projects[projectId];
  const runId = run?.projectId ?? projectId;
  const machine = run?.machine ?? null;
  const where = machine ? ` on ${machine}` : "";
  const main = Object.values(s.worktrees).find((w) => w.project_id === runId && w.is_main);
  if (!project || !main) {
    flash(`Couldn't start a task: that project has no main checkout${where}`, 6000);
    return;
  }
  try {
    await annotate(m.dir, note, marks);
    const dir = machine ? await sendMoment(m.dir, machine, runId) : m.dir;
    // Imported here so the tests, which load this file in node, don't need the daemon client.
    const { queueNewTask } = await import("./batch.ts");
    const { allCards } = await import("./cards.ts");
    const { kickBatches } = await import("./batchRunner.ts");
    const text = momentPrompt(dir, note, drew(marks), machine, !m.noScreenshot);
    const { kind, preset, ...launch } = on ?? {};
    const queued = queueNewTask({ text, projectId: runId, worktreeId: main.id, lane: MOMENTS_LANE, workspaceId: run?.workspaceId, ...(kind && { kind, launch }), ...(preset && { preset }) }, allCards());
    // Its own "Started" notice follows as soon as a slot is free.
    flash(`Queued for ${project.name}${where}: it starts when there's room`, 3000);
    kickBatches();
    // What it waits for, once that machine's memory and disk are read.
    const [{ readLoad }, { waitsNow }] = await Promise.all([import("./machineLoadWatch.ts"), import("./launchRoom.ts")]);
    await readLoad(machine, 10_000);
    const why = waitsNow().get(queued.tasks[0].id)?.why;
    if (why) flash(`Queued for ${project.name}${where}: ${why}. It starts by itself after that`, 6000);
  } catch (e) {
    flash(`Couldn't start a task: ${e instanceof Error ? e.message : String(e)}`, 6000);
  }
}

export function dismissMoment() {
  setMark({ kind: "idle" });
}

export function momentsDir(): Promise<string> {
  return invoke<string>("moments_dir");
}

/** True for ⇧⌘M. */
export const isMarkKey = (e: Pick<KeyboardEvent, "code" | "metaKey" | "shiftKey" | "altKey" | "ctrlKey">) =>
  e.code === "KeyM" && e.metaKey && e.shiftKey && !e.altKey && !e.ctrlKey;

/** ⇧⌘M from anywhere in the window, terminals included; returns the unsubscribe. */
export function startMoments(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (!isMarkKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
    void markMoment();
  };
  const onMove = (e: PointerEvent) => void (at = { x: Math.round(e.clientX), y: Math.round(e.clientY) });
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("pointermove", onMove, { capture: true, passive: true });
  return () => {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("pointermove", onMove, true);
  };
}

/** Feedback goes to the specific existing thread the user chose. The ordinary
 *  new-task and save-only actions never set up a layout trial. */
export async function feedbackMoment(saved: Extract<MarkState, {kind:"saved"}>, id: string, note: string, marks: MomentMarks | undefined, prompt: (dir: string) => string) {
  if (mark !== saved || !note.trim()) throw new Error("Mark this view and describe the change first.");
  const s = getState(), a = s.agents[id];
  const project = a && s.worktrees[a.worktree_id]?.project_id;
  if (!project || !a || a.archived) throw new Error("Choose an available thread.");
  const machine = s.machineOf[project] ?? s.machineOf[id];
  await annotate(saved.dir, note, marks);
  const dir = machine && inApp() ? await sendMoment(saved.dir, machine, project) : saved.dir;
  const { enqueue } = await import("./queue.ts");
  const now = getState().agents[id];
  if (mark !== saved || !now || now.archived || now.session_id !== a.session_id || now.worktree_id !== a.worktree_id)
    throw new Error("The moment or thread changed. Check the destination before sending.");
  const how = await enqueue(now, prompt(dir), {stay:true});
  if (mark === saved) dismissMoment();
  flash((how === "sent" ? "Sent feedback to " : "Queued feedback for ")+now.name);
}
