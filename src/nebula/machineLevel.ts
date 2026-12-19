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

/** Whether `card`'s lead decides its deletes (S149): its id there for that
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
