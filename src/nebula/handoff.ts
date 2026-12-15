// observatory:// links: an agent in one project handing a task to another.
// `open "observatory://new-task?project=<name or path>&prompt=<brief>&from=$NEBULA_AGENT_ID"`
// fills in the New task dialog; nothing starts until you click Start.
// Kept free of the app so its tests run under plain Node.

export interface Handoff {
  /** The project as the link names it: a name, its repo path, or a path in it. */
  project: string | null;
  prompt: string;
  /** The agent that opened the link, by its own say-so. */
  from: string | null;
}

export const MAX_PROMPT = 20_000;

/** What an agent id can be: letters, digits, - and _, as the daemon's are.
 *  A link's id is outside input, so anything else is refused before it's
 *  looked up. */
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const isAgentId = (id: string) => AGENT_ID.test(id);

/** The link, and what it asks for: `new-task`, `follow-up`. */
function readLink(url: string): { u: URL; action: string } | { error: string } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { error: "That isn't a link Observatory can read." };
  }
  if (u.protocol !== "observatory:") return { error: "That isn't an observatory:// link." };
  // `observatory://new-task?…` parses with new-task as the host.
  return { u, action: (u.hostname || u.pathname.replace(/^\/+/, "")).replace(/\/+$/, "") };
}

/** What an observatory:// link asks for, or null when it can't be read. */
export function linkAction(url: string): string | null {
  const read = readLink(url);
  return "error" in read ? null : read.action;
}

export function parseHandoff(url: string): Handoff | { error: string } {
  const read = readLink(url);
  if ("error" in read) return read;
  const { u, action } = read;
  if (action !== "new-task") return { error: `Observatory doesn't know the link action “${action || "(none)"}”.` };
  const prompt = (u.searchParams.get("prompt") ?? "").trim();
  if (!prompt) return { error: "The link has no task in it." };
  if (prompt.length > MAX_PROMPT) return { error: `The task in the link is over ${MAX_PROMPT.toLocaleString("en-US")} characters.` };
  const project = u.searchParams.get("project")?.trim() || null;
  const from = u.searchParams.get("from")?.trim() || null;
  return { project, prompt, from };
}

/** A lead's follow-up on one of its project's threads (lead.ts):
 *  `observatory://follow-up?agent=<id>&prompt=<text>&from=$NEBULA_AGENT_ID`.
 *  It opens the thread with the prompt in its reply box, unsent. */
export interface FollowUpLink {
  agent: string;
  prompt: string;
  from: string | null;
}

export function parseFollowUp(url: string): FollowUpLink | { error: string } {
  const read = readLink(url);
  if ("error" in read) return read;
  const { u, action } = read;
  if (action !== "follow-up") return { error: `Observatory doesn't know the link action “${action || "(none)"}”.` };
  const agent = u.searchParams.get("agent")?.trim() ?? "";
  if (!agent) return { error: "The follow-up link doesn't say which thread it's for." };
  if (!isAgentId(agent)) return { error: "The follow-up link names a thread Observatory doesn't know." };
  const prompt = (u.searchParams.get("prompt") ?? "").trim();
  if (!prompt) return { error: "The follow-up link has nothing to say." };
  if (prompt.length > MAX_PROMPT) return { error: `The follow-up in the link is over ${MAX_PROMPT.toLocaleString("en-US")} characters.` };
  return { agent, prompt, from: u.searchParams.get("from")?.trim() || null };
}

/** A link to one thread, from a message's ⋯ › Copy link to thread (S120):
 *  `observatory://thread?agent=<id>` opens it in the Read view. */
export const threadLink = (agent: string) => `observatory://thread?agent=${encodeURIComponent(agent)}`;

/** The thread a thread link names, or why it can't be read. */
export function parseThreadLink(url: string): { agent: string } | { error: string } {
  const read = readLink(url);
  if ("error" in read) return read;
  if (read.action !== "thread") return { error: `Observatory doesn't know the link action “${read.action || "(none)"}”.` };
  const agent = read.u.searchParams.get("agent")?.trim() ?? "";
  if (!agent) return { error: "The thread link doesn't say which thread." };
  return isAgentId(agent) ? { agent } : { error: "The thread link names a thread Observatory doesn't know." };
}

/** The thread a thread link opens, of `agents`, or why it can't. Own keys
 *  only: "constructor" or "__proto__" isn't a thread. */
export function linkedThread<A>(url: string, agents: Record<string, A>): A | { error: string } {
  const parsed = parseThreadLink(url);
  if ("error" in parsed) return parsed;
  return Object.hasOwn(agents, parsed.agent) ? agents[parsed.agent] : { error: "That thread isn't here any more." };
}

interface ProjectLike {
  id: string;
  name: string;
  repo_path: string;
}

const norm = (p: string) => p.replace(/\/+$/, "").replace(/^\/private\//, "/");

/** The one project `ref` names, by name (any case), repo path, or a path
 *  inside the repo; null when none or several do, for you to pick. */
export function matchProject<P extends ProjectLike>(projects: P[], ref: string | null): P | null {
  if (!ref) return null;
  const want = ref.trim();
  if (want.startsWith("/") || want.startsWith("~")) {
    const path = norm(want);
    // The deepest repo that holds the path, so a nested checkout wins.
    const holders = projects
      .filter((p) => {
        const repo = norm(p.repo_path);
        return path === repo || path.startsWith(`${repo}/`) || (want.startsWith("~") && repo.endsWith(path.slice(1)));
      })
      .sort((a, b) => b.repo_path.length - a.repo_path.length);
    if (holders.length === 0) return null;
    if (holders.length > 1 && norm(holders[0].repo_path).length === norm(holders[1].repo_path).length) return null;
    return holders[0];
  }
  const named = projects.filter((p) => p.name.toLowerCase() === want.toLowerCase());
  return named.length === 1 ? named[0] : null;
}

/** Who the dialog says the task is from. Only an agent this daemon knows
 *  gets named, so a link from a web page can't pass as one of yours. */
export function fromLabel(
  from: string | null,
  agents: Record<string, { name: string; worktree_id: string }>,
  projectOf: (worktreeId: string) => { name: string } | undefined,
): string {
  const a = from ? agents[from] : undefined;
  if (!a) return "From a link";
  const p = projectOf(a.worktree_id);
  return p ? `From ${a.name} in ${p.name}` : `From ${a.name}`;
}

/** What to put in your global CLAUDE.md / AGENTS.md so agents know how. */
export const HANDOFF_INSTRUCTION = `## Handing work to another project

When you find work that belongs in a different project than the one you're in, don't do it here. Hand it to that project through Observatory:

1. Write a brief someone could act on without this conversation: what you found, where (files, lines, commands), why it matters, and what done looks like.
2. Open it as a link, URL-encoding the brief:

   open "observatory://new-task?project=<project name or path>&prompt=<brief>&from=$NEBULA_AGENT_ID"

Observatory shows it as a New task for me to check and start. Tell me you've handed it off, and carry on with your own task.`;
