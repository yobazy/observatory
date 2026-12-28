// A project's lead and its bigger tasks (S207): which workspaces are its
// project's, and telling it where they stand. In an app and in a serve's own
// copy of the lead rules (src/headless/leads.ts), which has the workspaces the
// apps told its machine of (leadHandNote.ts).
import { IS_HAND } from "../web/platform";
import { holdRoster, heardRoster } from "./leadBook";
import { NO_TASKS, tasksLine } from "./leadPlans";
import type { State } from "./store";
import { placeOfProject, samePlace, workspacesIn, type Workspace } from "./workspaces";

/** The workspaces of a lead's project, on its machine; null on a serve no app
 *  has told of them. */
export function placesOf(s: Pick<State, "projects" | "machineOf" | "prefs">, projectId: string): Workspace[] | null {
  const project = s.projects[projectId];
  if (!project) return null;
  const place = placeOfProject(s, project);
  if (IS_HAND && s.prefs.workspaces === undefined) return null;
  return workspacesIn(s.prefs).filter((w) => samePlace(w, place));
}

/** A machine's own workspaces as its serve is told of them, for the leads there. */
export const placesOn = (prefs: Pick<State["prefs"], "workspaces">, machine: string | null): Workspace[] =>
  workspacesIn(prefs).flatMap(({ items: _, ...w }) => (w.machine === machine ? [{ ...w, machine: null }] : []));

/** Its next message says where its project's bigger tasks stand, when that
 *  isn't what it last heard. */
export function tellTasks(s: State, leadId: string, projectId: string) {
  // Not read yet, or never any.
  if (!s.prefs.workspaces) return;
  const list = placesOf(s, projectId);
  const line = list && tasksLine(list);
  if (!line || (line === NO_TASKS && !heardRoster(leadId))) return;
  holdRoster(leadId, line, true);
}
