// Things the app asks agents to do on the user's behalf: start one with a
// task, or hand a prompt to one that's idle on a branch.
import { isAttached, readSettings, request, send, sendInput } from "./client";
import { carried, namesHere } from "./carryFiles";
import { pressKeys, sizeFor } from "./screen";
import { promptKeys, stopKeys } from "./typed";
import { defaultAgentName } from "./status";
import { firstWords } from "./firstWords";
import { defaultKind } from "./harnesses";
import { flash, getState, setState, type State } from "./store";
import { remoteOf, type GitStatus, type ShipKind } from "./git";
import { BOOTING_MS } from "./queuegate";
import { createAgentFields } from "./launch.ts";
import { taskPreset } from "./gemini";
import { launchFor, type Picked } from "./startModel.ts";
import { adoptWorktreeOf, preflightTrust } from "./worktrees";
import { recordStart, type Origin } from "./lineage";
import { noteBegun } from "./startingRead";
import { beforeEnter, clearLimitMenu } from "./limitMenu";
import type { Agent, AgentKind, AgentPreset } from "./types";
import { withCareLine, type CareDefault } from "./care";
import { withCloseLine } from "./closeLine";
import { newThreadCareLine } from "./threadCare";

type Settings = Record<string, unknown>;

export { HARNESSES, defaultKind, enabledKinds } from "./harnesses";

/** `prompt` for whoever runs where `id` (a checkout, project or thread) is:
 *  on another machine, the files you attached on this one go along. */
async function carryTo(id: string, prompt: string): Promise<string> {
  const { machineOf, hubs } = getState();
  const machine = machineOf[id];
  if (!machine || !namesHere(prompt)) return prompt;
  const { sendOver } = await import("./dropfiles");
  return carried(prompt, machine, (path) => {
    const link = hubs[machine];
    if (link?.state !== "connected") throw new Error("it's out of reach");
    return sendOver(link.url, id, path);
  });
}

/** Start an agent in `worktree` and select it — unless `select: false`, for
 *  launches the user didn't make one by one (Dispatch's batches), which
 *  mustn't pull the terminal away from what they're looking at. Resolves
 *  with its id. `origin` is who started it, for the record of who started
 *  each thread (lineage.ts); unset is you. */
export async function createAgent(opts: {
  /** Unused with `pr`: nebula finds or makes the pull request's worktree. */
  worktree: string;
  kind: AgentKind;
  settings: Settings;
  prompt: string | null;
  preset?: AgentPreset;
  select?: boolean;
  /** This thread's own model and effort, over the preset's and Settings'
   *  (startModel.ts): New task's pick. */
  launch?: Picked;
  origin?: Origin;
  /** The GitHub issue or pull request it works on: the thread's menu opens it. */
  issueUrl?: string | null;
  /** The care it starts with, when picked (New task); unset is its project's
   *  default, else the app's. A Careful one is asked to keep its PRs draft. */
  care?: CareDefault;
  /** Start it on a pull request's own branch (startFrom.ts): nebula's
   *  CreatePrAgent checks `head` out in a worktree of its own (a fork's
   *  fetched as `pull/N/head`), or takes the one already on it. */
  pr?: { project: string; url: string; head: string };
  /** Its name, in place of the one it gives itself from the task. Until it
   *  has, it goes by the task's first words (firstWords.ts). */
  name?: string;
}): Promise<string | null> {
  const { settings, pr } = opts;
  const preset = opts.preset ?? taskPreset(settings, opts.kind, opts.launch);
  const kind = preset?.kind ?? opts.kind;
  const prompt = opts.prompt && (await carryTo(pr?.project ?? opts.worktree, opts.prompt));
  // What nebula passes to the CLI today (launch.ts): model and effort.
  const fields = createAgentFields(kind, launchFor(kind, settings, preset, opts.launch));
  // A PR's worktree may not exist yet, so its trust prompt shows as before.
  const s = getState();
  const prTree = pr && Object.values(s.worktrees).find((w) => w.project_id === pr.project && w.branch === pr.head);
  const worktree = pr ? prTree?.id : opts.worktree;
  if (!pr) await preflightTrust(kind, opts.worktree);
  // A lead is never checked, so it isn't told to wait for the check.
  const care = preset?.name === "Lead" ? undefined : (opts.care ?? newThreadCareLine(s, pr?.project ?? s.worktrees[opts.worktree]?.project_id));
  const composed = [preset?.prefix ?? "", withCareLine(prompt ?? "", care), preset?.postfix ?? ""]
    .map((s) => s.trim())
    .filter(Boolean)
    .join("\n\n");
  const taken = Object.values(getState().agents)
    .filter((a) => a.worktree_id === worktree)
    .map((a) => a.name);
  const common = {
    name: opts.name?.trim() || (preset?.name !== "Lead" && firstWords(opts.prompt ?? "")) || defaultAgentName(taken),
    kind,
    custom_harness: preset?.custom_harness ?? null,
    model: fields.model,
    effort: fields.effort,
    auto_title: !opts.name?.trim(),
    // A lead is a chat that stays, so it isn't asked when it can close.
    starting_prompt: (preset?.name === "Lead" ? composed : withCloseLine(composed, kind)) || null,
  };

  const created = pr
    ? await request("CreatePrAgent", { ...common, project: pr.project, pr_url: pr.url, head: pr.head })
    : await request("CreateAgent", { ...common, worktree, cloud_prompt: null, issue_url: opts.issueUrl ?? null });
  if (created && "Agent" in created) {
    recordStart(created.Agent, opts.origin);
    if (opts.prompt?.trim()) noteBegun(created.Agent, opts.prompt.trim());
    if (pr && !prTree) void adoptWorktreeOf(created.Agent);
    if (opts.select !== false) setState({ selectedSession: { Agent: created.Agent } });
    return created.Agent;
  }
  return null;
}

/** Type `prompt` into a live agent and submit it: the keys its CLI takes
 *  as a prompt line (promptKeys), then Enter as its own write, once the
 *  text has landed. One stopped at a usage limit is brought out of its menu
 *  first, or HeldAtLimit is thrown and nothing typed (limitMenu.ts). */
export async function deliverPrompt(agent: Agent, prompt: string) {
  const session = { Agent: agent.id };
  const text = await carryTo(agent.id, prompt);
  await clearLimitMenu(agent);
  await sendInput(session, promptKeys(agent.kind, text));
  await new Promise((r) => setTimeout(r, 150));
  await beforeEnter(agent);
  await sendInput(session, "\r");
}

/** Stop the turn under way: Esc, as a key press (stopKeys). The thread and
 *  its worktree stay. */
export const stopTurn = (agent: Agent) => pressKeys({ Agent: agent.id }, stopKeys(agent.kind));

/** ⌃C, as in a terminal: stops a running turn so you can change course.
 *  True when it was ⌃C, whether or not there was a turn to stop, so the
 *  caller leaves the key alone. */
export function stopOnCtrlC(e: KeyboardEvent, agent: Agent): boolean {
  if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.code !== "KeyC" || e.isComposing) return false;
  e.preventDefault();
  if (e.repeat || agent.status !== "running") return true;
  stopTurn(agent).then(
    () => flash(`Stopped ${agent.name}`, 1500),
    () => flash(`Couldn't stop ${agent.name}`, 4000),
  );
  return true;
}

/** Send a follow-up to an agent. One that's asleep (reaped when idle) is
 *  woken by attaching it, and gets the prompt once its CLI has had a moment
 *  to come up. `select: false` sends it without switching to it, asleep or
 *  not: a queued prompt or a lead's report shouldn't pull you off what you're
 *  looking at. `background` also skips the "Starting…" notice. */
export async function followUp(agent: Agent, text: string, opts: { select?: boolean; background?: boolean } = {}) {
  if (!opts.background && opts.select !== false) setState({ selectedSession: { Agent: agent.id } });
  if (!agent.alive) {
    if (!opts.background) flash(`Starting ${agent.name}…`);
    // Attaching is what wakes it. The terminal attaches the thread it
    // shows, but a lead's chat (or any view without that terminal) shows
    // none, so it would never wake: attach it here until the prompt is in.
    // So too when one shows it but it's still asleep: nebula may have refused
    // that attach (the thread was archived then), or its CLI has since ended.
    const session = { Agent: agent.id };
    await new Promise((r) => setTimeout(r, 200));
    const held = !isAttached(session) || !getState().agents[agent.id]?.alive;
    if (held) void send("Attach", { session, from_seq: null, ...sizeFor(agent.id) }).catch(() => {});
    try {
      const deadline = Date.now() + 20_000;
      while (!getState().agents[agent.id]?.alive) {
        if (Date.now() > deadline) throw new Error(`${agent.name} didn't start; try again once it's up`);
        await new Promise((r) => setTimeout(r, 300));
      }
      await new Promise((r) => setTimeout(r, 2_500));
      await deliverPrompt(getState().agents[agent.id] ?? agent, text);
    } finally {
      if (held) void send("Detach", { session }).catch(() => {});
    }
    return;
  }
  await deliverPrompt(getState().agents[agent.id] ?? agent, text);
}

/** Who should take a job on a worktree: an agent that's done and idle there
 *  (the selected one first, else the latest), a new one when there's none,
 *  or nobody while an agent is still mid-turn or waiting on you — its work
 *  isn't finished, and a second agent would commit it half-done. */
export type Taker =
  | { kind: "agent"; agent: Agent }
  | { kind: "new" }
  | { kind: "busy"; agent: Agent };

export function takerFor(s: State, worktreeId: string): Taker {
  const live = Object.values(s.agents).filter(
    (a) => a.worktree_id === worktreeId && !a.archived,
  );
  const now = Date.now();
  const busy = live.find(
    (a) =>
      a.status === "running" ||
      a.status === "needs_feedback" ||
      (a.status === "fresh" && now - a.status_changed_at < BOOTING_MS),
  );
  if (busy) return { kind: "busy", agent: busy };
  const idle = live
    .filter((a) => a.alive && (a.status === "finished" || a.status === "fresh"))
    .sort((a, b) => b.status_changed_at - a.status_changed_at);
  const sel = s.selectedSession;
  const chosen = idle.find((a) => sel && "Agent" in sel && sel.Agent === a.id) ?? idle[0];
  return chosen ? { kind: "agent", agent: chosen } : { kind: "new" };
}

/** Hand `prompt` to whoever should take it on `worktreeId`. Resolves with a
 *  line saying who took it, or rejects with why nobody could. */
export async function runOnWorktree(worktreeId: string, prompt: string, what: string) {
  const s = getState();
  const taker = takerFor(s, worktreeId);
  if (taker.kind === "busy") {
    throw new Error(`${taker.agent.name} is still working on this branch`);
  }
  if (taker.kind === "agent") {
    setState({ selectedSession: { Agent: taker.agent.id } });
    await deliverPrompt(taker.agent, prompt);
    flash(`Asked ${taker.agent.name} to ${what}`);
    return;
  }
  const settings = await readSettings();
  await createAgent({ worktree: worktreeId, kind: defaultKind(settings), settings, prompt });
  flash(`Started an agent to ${what}`);
}

/** Whether a DeleteWorktree failed only because the checkout has changes
 *  git won't drop without --force: the one refusal worth offering to force. */
export function needsForce(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return /modified or untracked files|use --force/i.test(msg);
}

export const SHIP_LABEL: Record<ShipKind, string> = {
  resolve: "Resolve",
  commit: "Commit & push",
  push: "Push",
};

/** What "done" means for each kind, in words for the notice. */
export function shipWhat(kind: ShipKind, branch: string): string {
  return kind === "resolve"
    ? `resolve the conflicts on ${branch}`
    : kind === "commit"
      ? `commit and push ${branch}`
      : `push ${branch}`;
}

/** The job, in the words the agent gets. Built from what git reports is
 *  checked out, not the row's name for it. */
export function shipPrompt(kind: ShipKind, git: GitStatus): string {
  const branch = git.branch ?? "HEAD";
  const remote = remoteOf(git);
  const push = `push ${branch} to ${remote}, setting the upstream if it has none. If the push is rejected because the remote moved, rebase onto it, resolve anything simple, and push again; stop and ask me before force-pushing or resolving real conflicts.`;
  if (kind === "resolve") {
    return `${branch} has merge conflicts from a merge or rebase in progress. Look at what is being merged, resolve the conflicts where the right answer is clear, and finish the merge or rebase. Stop and ask me about any conflict where both sides made real changes. Don't commit conflict markers.`;
  }
  if (kind === "commit") {
    return `Commit the uncommitted changes on ${branch}. Use clear commit messages, and split unrelated changes into separate commits. Don't commit secrets, build output, or anything .gitignore should cover. Then ${push} Finish with the commit hashes and whether the push succeeded.`;
  }
  return `${push[0].toUpperCase()}${push.slice(1)}`;
}
