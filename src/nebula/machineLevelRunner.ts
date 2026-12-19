// Saving a project's permissions level where it's applied, and reading
// another machine's back (machineLevel.ts).
import { cardFor, draftCard, patchCard, type PermissionLevel, type ProjectCard } from "./cards";
import { invokeOn } from "./hubs";
import { cardLevel, levelThere, levelToWrite } from "./machineLevel";
import { flash, getState } from "./store";
import type { Project } from "./types";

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
  }
  patchCard(project.id, { permissions: level }, base);
  return true;
}

/** Bring the cards of every connected machine's projects in step with the
 *  levels those machines use. One that can't be read is left for next time. */
export async function readLevels(): Promise<void> {
  const s = getState();
  const machines = Object.keys(s.hubs).filter((m) => s.hubs[m].state === "connected");
  await Promise.all(
    machines.map(async (machine) => {
      const projects = Object.values(s.projects).filter((p) => s.machineOf[p.id] === machine);
      if (!projects.length) return;
      try {
        const [settings, prefs] = await Promise.all([
          invokeOn<Record<string, unknown>>(machine, "read_settings"),
          invokeOn<Record<string, unknown>>(machine, "read_desktop_prefs"),
        ]);
        for (const p of projects) {
          const level = cardLevel(cardFor(p.id), getState().prefs.permissionsDefault, levelThere(settings, prefs, p.repo_path));
          if (level) patchCard(p.id, { permissions: level }, draftCard({ files: [], isGitRepo: true }));
        }
      } catch {
        // Out of reach, or an older serve.
      }
    }),
  );
}
