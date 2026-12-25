// A shell on a machine, from the phone (S71): a terminal tab named "phone"
// (so the Mac's list says where it came from) in a project's main checkout,
// one of its checkouts, or, for the machine itself, the first project's main
// checkout: nebula keeps every terminal in a checkout, so a machine with no
// projects has nowhere to put one. A live "phone" tab already in that
// checkout is opened again rather than another made. The machine and the
// daemon come in as `deps`, so the tests run it under Node.
import type { EntityId, Project, TerminalTab, Worktree } from "@shared/nebula/types";
import type { World } from "./reducer";
import { treeName } from "./copyFacts";
import { checkouts } from "./newTask";
import { track } from "@/metrics/track";

/** What the phone's terminal tabs are called. */
export const PHONE_TERMINAL = "phone";

/** The body of the CreateTerminal request for a phone's shell. */
export const shellBody = (worktree: string) => ({ worktree, name: PHONE_TERMINAL });

/** Where a shell opens: a project's main checkout, a checkout, or the
 *  machine (its first project's main checkout). */
export type ShellWhere = { project: string } | { worktree: string } | "machine";

export interface ShellAt {
  hostId: string;
  hostName: string;
  where: ShellWhere;
}

/** The project a machine's own shell opens in: the first one, by the
 *  desktop's order, that has a checkout. */
export function machineShellProject(world: World): Project | null {
  const projects = Object.values(world.projects).sort((a, b) => a.sort_order - b.sort_order);
  return projects.find((p) => checkouts(Object.values(world.worktrees), p.id).length > 0) ?? null;
}

/** The checkout a shell opens in, or why there's none. */
export function shellCheckout(world: World, where: ShellWhere, hostName: string): Worktree | string {
  const trees = Object.values(world.worktrees);
  if (where === "machine") {
    const p = machineShellProject(world);
    if (!p) return `No projects on ${hostName} yet: a terminal opens in a project's folder. Add one first.`;
    return checkouts(trees, p.id)[0];
  }
  if ("worktree" in where) return world.worktrees[where.worktree] ?? `That checkout isn't on ${hostName} any more.`;
  const name = world.projects[where.project]?.name;
  return checkouts(trees, where.project)[0] ?? `${name ?? "That project"} isn't on ${hostName} any more.`;
}

/** A live phone tab already in `worktree`, to open again. */
export function phoneTerminalIn(world: World, worktree: string): TerminalTab | null {
  return (
    Object.values(world.terminals)
      .filter((t) => t.worktree_id === worktree && t.name === PHONE_TERMINAL && t.alive)
      .sort((a, b) => a.sort_order - b.sort_order)[0] ?? null
  );
}

/** Where a terminal tab is, for its title: the project, and the branch when
 *  it isn't the main checkout. */
export function shellPlace(world: World, terminal: TerminalTab | undefined, hostId?: string): string | null {
  const wt = terminal ? world.worktrees[terminal.worktree_id] : undefined;
  if (!wt) return null;
  const project = world.projects[wt.project_id]?.name;
  return [project, wt.is_main ? null : treeName(hostId, wt, world.agents)].filter(Boolean).join(" · ") || null;
}

export interface ShellDeps {
  /** Wait for that machine, with its daemon's world in. */
  whenReady(hostId: string): Promise<void>;
  /** That machine's world, once it's in. */
  world(): World;
  request(variant: string, body: Record<string, unknown>): Promise<EntityId | null>;
}

export interface Shell {
  terminal: string;
  worktree: string;
  /** An existing phone tab, opened again. */
  reused: boolean;
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Its machine reached, then the checkout's phone tab, made if there's none. */
export async function openShell(at: ShellAt, deps: ShellDeps): Promise<Shell> {
  try {
    const shell = await open(at, deps);
    track("action", "terminal.new", { ok: true, kind: shell.reused ? "reused" : "new" }, at.hostId);
    return shell;
  } catch (e) {
    track("action", "terminal.new", { ok: false }, at.hostId);
    throw e;
  }
}

async function open(at: ShellAt, deps: ShellDeps): Promise<Shell> {
  try {
    await deps.whenReady(at.hostId);
  } catch (e) {
    throw new Error(`Couldn't reach ${at.hostName}: ${why(e)}`);
  }
  const world = deps.world();
  const wt = shellCheckout(world, at.where, at.hostName);
  if (typeof wt === "string") throw new Error(wt);
  const open = phoneTerminalIn(world, wt.id);
  if (open) return { terminal: open.id, worktree: wt.id, reused: true };
  let created: EntityId | null;
  try {
    created = await deps.request("CreateTerminal", shellBody(wt.id));
  } catch (e) {
    throw new Error(`Couldn't open a terminal: ${why(e)}`);
  }
  if (!created || !("Terminal" in created)) throw new Error("Couldn't open a terminal: the daemon didn't return it.");
  return { terminal: created.Terminal, worktree: wt.id, reused: false };
}
