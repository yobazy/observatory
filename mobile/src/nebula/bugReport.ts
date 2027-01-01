// Report a bug from the phone: a screenshot taken while the app is open (its
// own view, captured at that moment: the system's picture needs photo access)
// or Settings › Report a bug without one, a comment, and where you were. Sent
// the way New task starts one (startTask.ts): the picture goes up to the
// machine first (`POST /upload`, where its threads may read it), then a new
// thread in the observatory project, on a worktree of its own, whose brief
// is the comment, the picture's path and the metadata. Free of React Native:
// the uploader and the machine come in as deps, so the tests run it in Node.
import { useSyncExternalStore } from "react";
import type { Picked } from "@shared/nebula/startModel";
import type { AgentKind, Worktree } from "@shared/nebula/types";
import { freeBranch, baseFor, kindsOffered } from "./newTask";
import { startTask, type StartDeps, type Started } from "./startTask";
import type { Location, ProjectGroup } from "./projectGroups";

/** Where you were and what was running when you reported it. */
export interface BugMeta {
  /** The screen, by name ("thread", "settings"), as the metrics call it. */
  screen: string;
  /** The route as expo-router has it, such as /h/pc/thread/a-12. */
  path: string;
  /** The thread on screen, when it's one: "agent-3 on pc (a-12)". */
  thread?: string | null;
  /** "0.1.0 (1)", or "Development build". */
  version: string;
  /** What's running: the installed build or an update (appUpdate.ts's words). */
  running?: string | null;
  /** "ios 26.1". */
  platform: string;
  at: Date;
}

export interface BugReport {
  run?: { kind: AgentKind; picked: Picked };
  comment: string;
  /** The screenshot on this phone (a file: URI), or null without one. */
  shot: string | null;
  meta: BugMeta;
}

/** The project a report files into: observatory's repo. */
export const BUG_PROJECT = "observatory";

const two = (n: number) => String(n).padStart(2, "0");
/** `2026-12-21 14:03:07` in the phone's own time. */
export const localStamp = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;

/** The project to file into: observatory's, by its GitHub repo, else by name. */
export function bugGroup(groups: ProjectGroup[]): ProjectGroup | null {
  const repo = (g: ProjectGroup) => /^(github|git):.*\/observatory$/i.test(g.key);
  return groups.find(repo) ?? groups.find((g) => g.name.toLowerCase() === BUG_PROJECT) ?? null;
}

/** The machine to file on: `prefer` (the last used) when it has the project
 *  and is reached, else the first reached, else none. */
export function bugTarget(groups: ProjectGroup[], prefer: string | null): Location | null {
  const reached = bugGroup(groups)?.locations.filter((l) => l.online) ?? [];
  return reached.find((l) => l.hostId === prefer) ?? reached[0] ?? null;
}

/** The new worktree's branch: `bug-` and the comment's first words. */
export function bugBranch(comment: string): string {
  const words = comment
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
    .join("-");
  return words ? `bug-${words}` : "bug-report";
}

/** The new thread's brief: the comment, the picture's path on the machine,
 *  and where it happened. */
export function bugBrief(r: { comment: string; meta: BugMeta; imagePath: string | null }): string {
  const { meta } = r;
  const said = r.comment.trim();
  const lines = [
    "Bug report from the Observatory phone app (mobile/).",
    "",
    said || (r.imagePath ? "No comment: the screenshot shows it." : "No comment."),
    "",
    ...(r.imagePath ? [`Screenshot: ${r.imagePath} (the app's own view when the screenshot was taken; open it to see what was on screen)`] : []),
    `Screen: ${meta.screen} (${meta.path})`,
    ...(meta.thread ? [`Thread on screen: ${meta.thread}`] : []),
    `App: ${meta.version}${meta.running ? ` · ${meta.running}` : ""}`,
    `Phone: ${meta.platform}`,
    `When: ${localStamp(meta.at)} phone time (${meta.at.toISOString()})`,
    "",
    "Reproduce it, find the cause and fix it.",
  ];
  return lines.join("\n");
}

export interface BugDeps extends StartDeps {
  /** Send the picture up to `hostId`: the path it was saved at there. */
  upload(hostId: string, uri: string, name: string): Promise<string>;
  /** That machine's worktrees, so the branch is one the project hasn't got. */
  worktrees(): Worktree[];
}

export interface Filed {
  hostId: string;
  thread: string;
  name: string;
}

/** What a try that failed had already made on the machine. */
export interface Leftover {
  imagePath?: string;
  worktree?: string;
}

/** Thrown when the picture didn't go up: nothing was started. */
export class ShotError extends Error {}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The file name the picture goes up as. */
export const shotName = (at: Date) => `bug-${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}.jpg`;

/** Send `report` to `to`: the picture up, then a new thread with the brief.
 *  `left` is what a try that failed got done there: used, not made again. */
export async function sendBugReport(report: BugReport, to: Location, deps: BugDeps, left: Leftover = {}): Promise<Filed & { imagePath: string | null }> {
  let imagePath = left.imagePath ?? null;
  if (report.shot && !imagePath) {
    try {
      await deps.whenReady(to.hostId);
      imagePath = await deps.upload(to.hostId, report.shot, shotName(report.meta.at));
    } catch (e) {
      throw new ShotError(`Couldn't send the screenshot to ${to.hostName}: ${why(e)}`);
    }
  }
  const prompt = bugBrief({ comment: report.comment, meta: report.meta, imagePath });
  const kept = deps.worktrees().find((w) => w.id === left.worktree)?.id;
  const started: Started = await startTask(
    {
      hostId: to.hostId,
      hostName: to.hostName,
      settings: null,
      branches: kept ? [] : null,
      repo: to.path,
      what: (settings, local) => ({
        project: to.projectId,
        where: kept ? { worktree: kept } : { branch: freeBranch(bugBranch(report.comment), deps.worktrees(), to.projectId, local), base: baseFor(settings, null) },
        run: report.run ?? { kind: kindsOffered(settings)[0] },
        prompt,
      }),
    },
    deps,
  );
  if (!("thread" in started)) throw new Error("It opened a terminal, not a thread.");
  return { hostId: to.hostId, thread: started.thread, name: started.name, imagePath };
}

// The sheet's state: open with a picture, open without, or closed. One at a
// time; a screenshot while it's open doesn't replace what you're writing.
export interface BugDraft {
  shot: string | null;
  meta: BugMeta;
}

let draft: BugDraft | null = null;
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());

/** Open the sheet; false when one is open already. */
export function openBugReport(d: BugDraft): boolean {
  if (draft) return false;
  draft = d;
  changed();
  return true;
}

export function closeBugReport() {
  draft = null;
  changed();
}

export const bugDraft = () => draft;
const onBug = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useBugDraft = () => useSyncExternalStore(onBug, bugDraft, bugDraft);
