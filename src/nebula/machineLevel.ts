// A project on another machine: its permissions level is that machine's to
// apply (its serve reads it from its own nebula settings,
// permission_serve.rs), so a level picked here is written there, and the
// card says what that machine holds. Nothing here loosens a machine on its
// own: only a pick is written. The reading is pure, so its tests run in Node.
import { PERMISSIONS_DEFAULT, permissionOf, projectPermissions, type PermissionLevel, type ProjectCard } from "./cards.ts";
import { entryIn } from "./projectFields.ts";

/** The level a machine uses for its `repo`, read as its serve reads it: the
 *  project's own in nebula's settings, else its desktop prefs' default. */
export function levelThere(settings: Record<string, unknown>, prefs: Record<string, unknown>, repo: string): PermissionLevel {
  return permissionOf(entryIn(settings, repo).permissions) ?? permissionOf(prefs.permissionsDefault) ?? PERMISSIONS_DEFAULT;
}

/** The level to put on a project's card so it says what its machine does, or
 *  null when the card (or this app's default, `global`) says so already. */
export function cardLevel(card: Pick<ProjectCard, "permissions"> | null, global: unknown, there: PermissionLevel): PermissionLevel | null {
  return projectPermissions(card, global).level === there ? null : there;
}

/** Whether `card`'s lead decides its deletes (S156): its id there for that
 *  lead, not one that's gone. */
export const leadDecidesOn = (card: Pick<ProjectCard, "leadDecides"> | null, leadId: string | undefined): boolean => !!leadId && card?.leadDecides === leadId;

/** Bringing a card and its machine in step on which lead decides deletes:
 *  the machine's word wins, unless it names a thread that's gone and the
 *  card's lead took its place (it was restarted from here). */
export function leadDecidesStep(
  card: Pick<ProjectCard, "leadDecides" | "lead"> | null,
  there: string | undefined,
  alive: (id: string) => boolean,
): { write: string } | { patch: string | undefined } | null {
  const here = card?.leadDecides;
  if (here === there) return null;
  if (here && there && here === card?.lead?.agentId && alive(here) && !alive(there)) return { write: here };
  return { patch: there };
}

/** What to write on the machine for a pick here: the level, or for "use the
 *  default" the one this app's default names, since the machine has its own. */
export function levelToWrite(pick: PermissionLevel | undefined, global: unknown): PermissionLevel {
  return pick ?? projectPermissions(null, global).level;
}

/** The copies other machines have of this Mac's project `id` (store.ts
 *  projectTwins: their project to this Mac's), by machine name. The list
 *  shows them as one project, but each machine applies its own level to its
 *  copy, so the project's page shows theirs under this Mac's. */
export function copiesOf<P extends { id: string }>(
  id: string,
  twins: ReadonlyMap<string, string>,
  projects: Record<string, P>,
  machineOf: Record<string, string>,
): { project: P; machine: string }[] {
  const out: { project: P; machine: string }[] = [];
  for (const [theirs, mine] of twins) {
    const project = projects[theirs];
    const machine = machineOf[theirs];
    if (mine === id && project && machine) out.push({ project, machine });
  }
  return out.sort((a, b) => a.machine.localeCompare(b.machine));
}

/** Which machines a project is on, said beside its folder at the top of its
 *  page: "On pc" for one that's only there, "Also on pc" for one this Mac
 *  has too; null for this Mac's alone. */
export function machinesLine(own: string | null | undefined, copies: readonly { machine: string }[]): string | null {
  if (own) return `On ${own}`;
  const names = [...new Set(copies.map((c) => c.machine))];
  if (!names.length) return null;
  return `Also on ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}`;
}

/** The line under "On pc" on a project's page: whose level it is, or why
 *  there's none to show. `read`: the machine has said its level since the
 *  app started; "failed": it was asked and couldn't say. */
export function thereLine(machine: string, connected: boolean, read: boolean | "failed"): string {
  if (!connected) return read === true ? `${machine} isn't connected. This is its level when last connected.` : `${machine} isn't connected, so its level can't be read.`;
  if (read === "failed") return `Couldn't read ${machine}'s level. Picking one sets it there.`;
  if (!read) return `Asking ${machine} for its level.`;
  return `Threads on ${machine} use this level, not the one above.`;
}
