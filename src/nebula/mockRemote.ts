// The browser preview's other machine (S44): made-up threads on the first
// machine in Settings › Machines, joined to the demo list as a connection
// would join them, so the one list, its tags and the machine filter can be
// seen without a tailnet. `?hub=down` shows it lost ("unreachable since").
// Never loaded in the app.
import { getState, setState } from "./store";
import { handle } from "./client";
import { machineList } from "./machines";
import type { Agent, AgentStatus, Project, TerminalTab, Worktree } from "./types";
import type { PortReach } from "./serving";
import type { HubLink } from "./remote";

const now = Date.now();
const min = 60_000;
const HOME = "/home/dev/Programming";

const projects: Project[] = [
  // The demo's storefront, cloned on pc too: one project in the list.
  { id: "pc-p0", name: "storefront", repo_path: `${HOME}/storefront`, sort_order: 0 },
  { id: "pc-p1", name: "render-farm", repo_path: `${HOME}/render-farm`, sort_order: 1 },
  // The assistant's own folder (S97): pc keeps it.
  { id: "pc-as", name: "assistant", repo_path: "/home/dev/.local/share/observatory/assistant", sort_order: 2 },
];

const worktrees: Worktree[] = [
  { id: "pc-w0", project_id: "pc-p0", path: `${HOME}/storefront-worktrees/nightly-reindex`, branch: "nightly-reindex", is_main: false, sort_order: 1 },
  { id: "pc-w1", project_id: "pc-p1", path: `${HOME}/render-farm`, branch: "main", is_main: true, sort_order: 0 },
  { id: "pc-wm0", project_id: "pc-p0", path: `${HOME}/storefront`, branch: "main", is_main: true, sort_order: 0 },
  { id: "pc-was", project_id: "pc-as", path: "/home/dev/.local/share/observatory/assistant", branch: "main", is_main: true, sort_order: 0 },
];

function agent(id: string, worktree_id: string, name: string, status: AgentStatus, ago: number, prompt: string, extra: Partial<Agent> = {}): Agent {
  return {
    id,
    worktree_id,
    name,
    status,
    archived: false,
    archived_at: 0,
    unseen: false,
    status_changed_at: now - ago * min,
    kind: "claude",
    custom_harness: null,
    model: "opus",
    effort: null,
    session_id: `s-${id}`,
    cloud_session_id: null,
    issue_url: null,
    role: "worker",
    sort_order: 0,
    alive: true,
    recent_prompts: [{ text: prompt, submitted_at: now - ago * min }],
    ...extra,
  };
}

const agents: Agent[] = [
  // Its output names the dev server it started, which listens on 127.0.0.1
  // alone (mockPortsReach), so its note shows.
  agent("pc-a1", "pc-w0", "Nightly Search Reindex", "running", 3, "serve localhost:4321 and rebuild the search index overnight without locking the catalog"),
  agent("pc-a2", "pc-w1", "GPU Thumbnails", "needs_feedback", 6, "render product thumbnails on the GPU queue", { kind: "codex", model: "gpt-5.5" }),
  agent("pc-a3", "pc-w1", "Frame Cache", "finished", 40, "cache rendered frames between runs", { unseen: true }),
  // pc's own storefront lead, beside this Mac's: both show under the project.
  agent("pc-lead", "pc-wm0", "Lead storefront", "finished", 12, "[observatory] finished: Nightly Search Reindex on nightly-reindex", { model: "sonnet" }),
  agent("pc-assistant", "pc-was", "Assistant", "finished", 18, "what's waiting on me?", { model: "sonnet", role: "orchestrator" }),
];

/** The render farm's run command, running: the mock's TailOutput prints
 *  localhost:5173 for it, which shows at pc's host. */
const terminals: TerminalTab[] = [
  { id: "pc-t1", worktree_id: "pc-w1", name: "Run", alive: true, run_command: "npm run dev", sort_order: 0 },
];

/** pc's answer for its dev servers' ports: all up; 4321 on 127.0.0.1 only,
 *  and every one with `?serve=local`. */
export function mockPortsReach(ports: number[]): PortReach[] {
  const local = new URLSearchParams(location.search).get("serve") === "local";
  return ports.map((port) => ({ port, open: true, loopback_only: local || port === 4321 }));
}

function link(url: string, state: HubLink["state"], since: number | null, reason: string | null): HubLink {
  return { url, state, since, reason, loaded: state === "connected" || since !== null };
}

/** Join the made-up machine's threads, and say how each machine is. */
export function startMockHubs() {
  const peers = machineList(getState().prefs);
  if (!peers.length) return;
  const down = new URLSearchParams(location.search).get("hub") === "down";
  const [first, ...rest] = peers;
  handle({ Snapshot: { projects, worktrees, agents, terminals } }, first.name);
  const hubs: Record<string, HubLink> = {
    [first.name]: down
      ? link(first.url, "unreachable", now - 23 * min, `Lost the connection to Observatory on ${first.name}.`)
      : link(first.url, "connected", null, null),
  };
  for (const p of rest) hubs[p.name] = link(p.url, "unreachable", now - 5 * min, "No answer in 5 seconds.");
  setState({ hubs });
}

/** Retry in the preview: it looks for a moment, and the made-up machine is back. */
export function retryMockHub(name: string) {
  const h = getState().hubs[name];
  if (!h) return;
  setState((s) => ({ hubs: { ...s.hubs, [name]: { ...h, state: "connecting" } } }));
  setTimeout(() => setState((s) => ({ hubs: { ...s.hubs, [name]: { ...h, state: "connected", since: null, reason: null } } })), 900);
}

let added = 0;

/** Add a folder as a project on the made-up machine, with its main checkout,
 *  as its daemon's upserts would. */
export function addMockProject(machine: string, path: string): string {
  const id = `pc-added-${++added}`;
  const name = path.replace(/\/+$/, "").split("/").pop() || path;
  handle({ EntityUpserted: { entity: { Project: { id, name, repo_path: path, sort_order: 9 } } } }, machine);
  handle(
    { EntityUpserted: { entity: { Worktree: { id: `${id}-w`, project_id: id, path, branch: "main", is_main: true, sort_order: 0 } } } },
    machine,
  );
  return id;
}

/** The made-up machine's folders, for its folder browser (list_folders,
 *  inspect_folder): by path, each child's name and whether it's a git
 *  checkout. `?folders=fail` makes listing fail, `?folders=slow` slow, and
 *  `?folders=gone` lists ~/Programming as missing (where Browse starts). */
const FOLDERS: Record<string, [string, boolean][]> = {
  "/": [["data", false], ["home", false], ["srv", false]],
  "/home": [["dev", false]],
  "/home/dev": [["Desktop", false], ["Documents", false], ["Downloads", false], ["Programming", false]],
  "/home/dev/Documents": [["Notes", false], ["Receipts", false]],
  [HOME]: [
    ["dotfiles", true],
    ["experiments", false],
    ["garden-planner", true],
    ["observatory", true],
    ["render-farm", true],
    ["storefront", true],
    ["storefront-worktrees", false],
  ],
  [`${HOME}/experiments`]: [["ml-notes", true], ["sketches", false]],
  [`${HOME}/observatory`]: [["docs", false], ["mobile", false], ["scripts", false], ["src", false], ["src-tauri", false]],
  [`${HOME}/storefront-worktrees`]: [["nightly-reindex", true]],
};

const trimmed = (p: string) => p.replace(/\/+$/, "") || "/";
const parentOf = (p: string) => (p === "/" ? null : p.slice(0, p.lastIndexOf("/")) || "/");
const nameOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);
/** Whether `p` is one of the made-up folders, and whether it's a checkout. */
function known(p: string): { git: boolean } | null {
  const up = parentOf(p);
  const row = up ? FOLDERS[up]?.find(([n]) => n === nameOf(p)) : undefined;
  return row ? { git: row[1] } : FOLDERS[p] ? { git: false } : null;
}
const inGit = (p: string | null): boolean => !!p && (!!known(p)?.git || inGit(parentOf(p)));

let clones = 0;
const cloning: Record<string, { at: number; path: string }> = {};

/** Its projects' entries in nebula's settings, by repo. */
const settings: Record<string, Record<string, string>> = {};

/** The made-up machine's answer to an app command (hubs.ts invokeOn). */
let assistantOn = true;
export function mockInvoke<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const how = new URLSearchParams(location.search).get("folders");
  const reply = (v: unknown, ms = how === "slow" ? 2500 : 450) => new Promise<T>((r) => setTimeout(() => r(v as T), ms));
  const fail = (why: string) => new Promise<T>((_, no) => setTimeout(() => no(new Error(why)), 450));
  const at = typeof args.path === "string" && args.path ? trimmed(args.path) : "/home/dev";
  if (cmd === "usage_report") return import("./mock").then(({ mockUsage }) => {
    // This Mac's made-up hours, at half the size, spent by pc's threads.
    const here = mockUsage();
    const its = [...new Set(here.buckets.map((b) => b.session))].slice(0, 3);
    const buckets = here.buckets.flatMap((b) => {
      const a = agents[its.indexOf(b.session)];
      return a ? [{ ...b, session: a.session_id!, source: a.kind, model: a.kind === "codex" ? "gpt-6-astra" : "claude-opus-5-5", cwd: worktrees.find((w) => w.id === a.worktree_id)!.path, responses: Math.ceil(b.responses / 2), output: Math.round(b.output / 2), cacheRead: Math.round(b.cacheRead / 2) }] : [];
    });
    return reply({ ...here, files: 12, buckets });
  });
  if (cmd === "home_dir") return reply("/home/dev", 0);
  if (cmd === "inspect_folder") {
    const k = known(at);
    return reply({ exists: !!k, path: at, inGitRepo: inGit(at), empty: !FOLDERS[at]?.length }, 0);
  }
  if (cmd === "list_folders") {
    if (how === "fail") return fail("Couldn't reach Observatory on the machine: connection refused.");
    if (!known(at) || (how === "gone" && at.startsWith(HOME))) return fail(`${at}: No such file or directory (os error 2)`);
    const rows = FOLDERS[at] ?? [];
    return reply({
      path: at,
      parent: parentOf(at),
      folders: rows.map(([n]) => n),
      repo: !!known(at)?.git,
      checkouts: rows.filter(([, g]) => g).map(([n]) => n),
    });
  }
  // Where its checkouts came from: render-farm was never pushed anywhere.
  if (cmd === "git_origin") return reply(nameOf(at) === "render-farm" ? null : `git@github.com:acme/${nameOf(at)}.git`, 0);
  // A clone into its folders (New task's Clone on pc, RunOnField.tsx): a few steps of
  // progress, then the checkout is there.
  if (cmd === "clone_start") {
    const { parent, name } = args as Record<string, string>;
    const id = `mock-clone-${++clones}`;
    cloning[id] = { at: 0, path: `${trimmed(parent)}/${name}` };
    return reply(id, 100);
  }
  if (cmd === "clone_poll") {
    const job = cloning[args.id as string];
    if (!job) return fail("No such clone.");
    job.at += 1;
    if (job.at < 5) return reply({ phase: "Receiving objects", percent: job.at * 20, done: false, path: null, error: null }, 100);
    delete cloning[args.id as string];
    const up = parentOf(job.path) ?? "/";
    FOLDERS[up] = [...(FOLDERS[up] ?? []).filter(([n]) => n !== nameOf(job.path)), [nameOf(job.path), true]];
    return reply({ phase: null, percent: 100, done: true, path: job.path, error: null }, 100);
  }
  if (cmd === "clone_cancel") return reply(null, 0);
  // Its nebula settings, where a project's permissions level is kept.
  if (cmd === "read_settings") return reply({ codex_enabled: true, opencode_enabled: true, opencode_model: "ollama/qwen3:8b", projects: structuredClone(settings) }, 0);
  if (cmd === "read_desktop_prefs") return reply({}, 0);
  // The assistant (S97), which pc keeps until Settings moves it.
  if (cmd === "assistant_status") return reply({ on: assistantOn, kept: assistantOn, agentId: assistantOn ? "pc-assistant" : null, why: null, home: assistantOn ? "pc" : null }, 0);
  if (cmd === "write_desktop_prefs") {
    assistantOn = (args.prefs as { assistantOn?: boolean }).assistantOn ?? assistantOn;
    return reply(null, 300);
  }
  if (cmd === "write_project_setting") {
    if (new URLSearchParams(location.search).get("level") === "fail") return fail("connection lost");
    const { repo, field, value } = args as Record<string, string>;
    settings[repo] = { ...settings[repo], [field]: value };
    return reply(null, 100);
  }
  return fail(`${cmd} isn't in the preview.`);
}
