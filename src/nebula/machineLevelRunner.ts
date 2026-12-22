// Saving a project's permissions level where it's applied, and reading
// another machine's back (machineLevel.ts).
import { cardFor, draftCard, patchCard, saveCard, type PermissionLevel, type ProjectCard } from "./cards";
import { readCardSources } from "./client";
import { invokeOn } from "./hubs";
import { cardLevel, leadDecidesStep, levelThere, levelToWrite } from "./machineLevel";
import { entryIn } from "./projectFields";
import { flash, getState } from "./store";
import type { Project } from "./types";

/** What each other machine said its project's level is, by project id, since
 *  the app started: read from it (readLevels) or written to it here. A card
 *  alone can't say: with none, or one never brought in step, it shows this
 *  Mac's default, which is not that machine's. */
const said = new Map<string, PermissionLevel>();
/** The machines whose last read failed: out of reach, or a server too old to say. */
const unread = new Set<string>();
const watchers = new Set<() => void>();
let saidVersion = 0;
/** Writes so far, and the one that last set each project: a read begun
 *  before a write mustn't put the older level back when it returns. */
let writes = 0;
const wroteAt = new Map<string, number>();

function changed() {
  saidVersion++;
  watchers.forEach((w) => w());
}

function note(id: string, level: PermissionLevel) {
  if (said.get(id) === level) return;
  said.set(id, level);
  changed();
}

function noteRead(machine: string, ok: boolean) {
  if (unread.has(machine) === !ok) return;
  if (ok) unread.delete(machine);
  else unread.add(machine);
  changed();
}

/** Whether the last try at reading `machine`'s levels failed. */
export const readFailed = (machine: string): boolean => unread.has(machine);

/** The level another machine holds for its project `id`, or undefined when
 *  it hasn't been read yet. */
export const levelSaid = (id: string): PermissionLevel | undefined => said.get(id);

/** For useSyncExternalStore: told when a machine's word on a level changes. */
export function watchLevels(onChange: () => void): () => void {
  watchers.add(onChange);
  return () => void watchers.delete(onChange);
}
export const levelsVersion = () => saidVersion;

/** Set `project`'s level (undefined: the default). On another machine it's
 *  written there first, and the card only changes once it's saved. False,
 *  having said why, when it wasn't. */
export async function setLevel(project: Project, level: PermissionLevel | undefined, base: ProjectCard): Promise<boolean> {
  const s = getState();
  const machine = s.machineOf[project.id] ?? null;
  if (machine) {
    const value = levelToWrite(level, s.prefs.permissionsDefault);
    try {
      await invokeOn(machine, "write_project_setting", { repo: project.repo_path, field: "permissions", value });
    } catch (e) {
      flash(`Couldn't change permissions on ${machine}: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
    wroteAt.set(project.id, ++writes);
    note(project.id, value);
  }
  patchCard(project.id, { permissions: level }, base);
  return true;
}

/** Set the level another machine holds for its copy of a project, from this
 *  Mac's page of it. Its card may not be here yet: one is drafted from its
 *  files, as readLevels() does. False, having said why, when it wasn't set. */
export async function setLevelThere(project: Project, level: PermissionLevel): Promise<boolean> {
  const base = cardFor(project.id) ?? (await readCardSources(project.repo_path).then(draftCard, () => null));
  if (!base) {
    flash(`Couldn't read ${project.name} on ${getState().machineOf[project.id] ?? "its machine"}.`);
    return false;
  }
  return setLevel(project, level, base);
}

/** Let the lead `leadId` decide `project`'s deletes (S156), or nobody but
 *  you: on the machine it's on first, as setLevel() does. */
export async function setLeadDecides(project: Project, leadId: string | undefined, base: ProjectCard): Promise<boolean> {
  const machine = getState().machineOf[project.id] ?? null;
  if (machine) {
    try {
      await invokeOn(machine, "write_project_setting", { repo: project.repo_path, field: "lead_decides", value: leadId ?? "" });
    } catch (e) {
      flash(`Couldn't change who decides on ${machine}: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  }
  patchCard(project.id, { leadDecides: leadId }, base);
  return true;
}

/** Put a card's fields back to their defaults (`patch`), a project's level
 *  among them on the machine it's on. */
export function resetCard(key: string, patch: Partial<ProjectCard>) {
  const card = cardFor(key);
  const project = getState().projects[key];
  if (!card) return;
  if (project && "permissions" in patch) void setLevel(project, undefined, card);
  else saveCard(key, { ...card, ...patch });
}

/** Bring the cards of every connected machine's projects in step with the
 *  levels those machines use, and the lead that decides there. One that can't be read is left for next time. */
export async function readLevels(): Promise<void> {
  const s = getState();
  const machines = Object.keys(s.hubs).filter((m) => s.hubs[m].state === "connected");
  const before = writes;
  await Promise.all(
    machines.map(async (machine) => {
      const projects = Object.values(s.projects).filter((p) => s.machineOf[p.id] === machine);
      if (!projects.length) return;
      try {
        const [settings, prefs] = await Promise.all([
          invokeOn<Record<string, unknown>>(machine, "read_settings"),
          invokeOn<Record<string, unknown>>(machine, "read_desktop_prefs"),
        ]);
        const alive = (id: string) => getState().agents[id]?.archived === false;
        noteRead(machine, true);
        for (const p of projects) {
          // Set from here since this read began: what it has is the older level.
          const older = () => (wroteAt.get(p.id) ?? 0) > before;
          if (!older()) note(p.id, levelThere(settings, prefs, p.repo_path));
          const card = cardFor(p.id);
          const step = leadDecidesStep(card, entryIn(settings, p.repo_path).lead_decides, alive);
          if (card && step && "patch" in step) patchCard(p.id, { leadDecides: step.patch }, card);
          else if (card && step && "write" in step) await setLeadDecides(p, step.write, card);
          const level = () => cardLevel(cardFor(p.id), getState().prefs.permissionsDefault, levelThere(settings, prefs, p.repo_path));
          if (older() || !level()) continue;
          // With no card yet, one drafted from its files as its page would: a
          // blank one would count as saved, with its checks turned off.
          const base = cardFor(p.id) ?? (await readCardSources(p.repo_path).then(draftCard, () => null));
          const now = level();
          // Again: a pick may have landed while its files were read.
          if (base && now && !older()) patchCard(p.id, { permissions: now }, base);
        }
      } catch {
        // Out of reach, or an older serve.
        noteRead(machine, false);
      }
    }),
  );
}
