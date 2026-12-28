// Where a chat that belongs to no project goes from the phone, as the
// desktop's chatsStart.ts has it: the chats' folder on the assistant's
// machine when that's reached, made with the first chat there, with its
// agent's trust prompt answered, as nobody would see it. The machine comes in
// as `deps`, so the tests run it under Node.
import { chatsFolder, chatsIn, chattedAt, isChats } from "@shared/nebula/chats";
import { LAUNCH } from "@shared/nebula/launch";
import type { Agent, AgentKind, EntityId, Project, Worktree } from "@shared/nebula/types";
import { kindsOffered } from "./newTask";
import type { World } from "./reducer";

type Settings = Record<string, unknown>;

export interface ChatDeps {
  whenReady(): Promise<void>;
  invoke<T>(cmd: string, args: Record<string, unknown>): Promise<T>;
  request(variant: string, body: Record<string, unknown>): Promise<EntityId | null>;
  world(): Pick<World, "projects" | "worktrees">;
  /** The project's checkout once its row is in; null when it doesn't come. */
  checkout(project: string): Promise<Worktree | null>;
}

export interface ChatPlace {
  settings: Settings;
  kind: AgentKind;
  project: string;
  worktree: string;
  path: string;
}

/** Being made, by machine: two chats sent together share one folder. */
const making = new Map<string, Promise<string>>();

async function make(name: string, deps: ChatDeps): Promise<string> {
  const home = await deps.invoke<string | null>("home_dir", {});
  if (!home) throw new Error(`Couldn't find the home folder on ${name}.`);
  const created = await deps.request("AddProject", { path: chatsFolder(home), name: "Chats", create_missing: true });
  if (!created || !("Project" in created)) throw new Error(`${name} didn't return the folder for chats.`);
  return created.Project;
}

/** `run`: the agent picked for it, when that machine has it; else its default. */
export async function chatPlace(at: { hostId: string; hostName: string }, deps: ChatDeps, run?: AgentKind | null): Promise<ChatPlace> {
  try {
    await deps.whenReady();
  } catch (e) {
    throw new Error(`Couldn't reach ${at.hostName}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const settings = (await deps.invoke<Settings | null>("read_settings", {})) ?? {};
  const has = kindsOffered(settings);
  const kind = has.find((k) => k === run) ?? has[0];
  let project = Object.values<Project>(deps.world().projects).find(isChats)?.id;
  if (!project) {
    const going = making.get(at.hostId) ?? make(at.hostName, deps).finally(() => making.delete(at.hostId));
    making.set(at.hostId, going);
    project = await going;
  }
  const tree = await deps.checkout(project);
  if (!tree) throw new Error("The folder for chats didn't open. Try again.");
  const step = LAUNCH[kind].preflightTrust;
  // Refused, the agent asks in its terminal instead.
  if (step) await deps.invoke("trust_folder", { step, folder: tree.path, roots: [tree.path] }).catch(() => {});
  return { settings, kind, project, worktree: tree.id, path: tree.path };
}

/** The machine a new chat runs on: the assistant's when it's reached, else
 *  the usual one, else any that is. */
export function chatHost<M extends { hostId: string; online: boolean }>(machines: readonly M[], assistant: string | undefined, usual: string | null): M | null {
  const up = machines.filter((m) => m.online);
  return up.find((m) => m.hostId === assistant) ?? up.find((m) => m.hostId === usual) ?? up[0] ?? null;
}

export interface PhoneChat {
  hostId: string;
  hostName: string;
  agent: Agent;
}

/** Every machine's chats, the last one you spoke in first. */
export const chatsAcross = (machines: readonly { hostId: string; name: string; world: World }[]): PhoneChat[] =>
  machines
    .flatMap((m) => chatsIn(m.world).map((agent) => ({ hostId: m.hostId, hostName: m.name, agent })))
    .sort((a, b) => chattedAt(b.agent) - chattedAt(a.agent));

/** Whether what Home kept for next time was for a chat. */
export function keptChat(raw: string | null): boolean {
  try {
    return (JSON.parse(raw ?? "{}") as { chatting?: unknown } | null)?.chatting === true;
  } catch {
    return false;
  }
}
