// Which machine a command goes to (S44). In the Mac app every `invoke` goes
// through routedCore.ts, which asks this: a command whose arguments name
// another machine's thread, shell, checkout or project, or a path inside one
// of its checkouts, goes over that machine's connection instead of to this
// Mac. Anything that only works here (Finder, an editor, the in-app
// browser) is refused for another machine's things, with the reason.
//
// The pure part, kept apart so tests can load it without the store.
import type { Tables } from "./remote.ts";

export interface RouteIndex {
  /** Another machine's projects, checkouts, threads and shells, by id. */
  ids: Map<string, string>;
  /** Its threads' harness session ids (the Read view's transcript). */
  sessions: Map<string, string>;
  /** Every known checkout and repo folder, longest first, with its machine
   *  (null: this Mac), so a path goes to the one it's inside. */
  paths: [string, string | null][];
}

export const EMPTY_INDEX: RouteIndex = { ids: new Map(), sessions: new Map(), paths: [] };

export function routeIndex(s: Tables): RouteIndex {
  const remote = Object.keys(s.machineOf);
  if (!remote.length) return EMPTY_INDEX;
  const ids = new Map(remote.map((id) => [id, s.machineOf[id]]));
  const sessions = new Map<string, string>();
  for (const a of Object.values(s.agents)) {
    const m = s.machineOf[a.id];
    if (m && a.session_id) sessions.set(a.session_id, m);
  }
  const paths: [string, string | null][] = [
    ...Object.values(s.worktrees).map((w) => [w.path, s.machineOf[w.id] ?? null] as [string, string | null]),
    ...Object.values(s.projects).map((p) => [p.repo_path, s.machineOf[p.id] ?? null] as [string, string | null]),
  ].filter(([p]) => p.replace(/\/+$/, "").length > 0); // a checkout at "/" would take every path
  paths.sort((a, b) => b[0].length - a[0].length);
  return { ids, sessions, paths };
}

/** The machine a path is inside one of the checkouts of; null for this Mac
 *  or a path no checkout holds. */
export function machineOfPath(path: string, index: RouteIndex): string | null {
  const p = path.replace(/\/+$/, "");
  for (const [base, machine] of index.paths) {
    const b = base.replace(/\/+$/, "");
    if (p === b || p.startsWith(`${b}/`)) return machine;
  }
  return null;
}

/** Fields of a daemon request (`{"ArchiveAgent": {id}}`) that name a thing by id. */
const ID_FIELDS = ["id", "worktree", "worktree_id", "project", "project_id", "agent", "agent_id"];
/** Arguments that are a path, or a list of them. */
const PATH_ARGS = ["path", "root", "repo", "cwd", "folder", "paths", "roots", "repos"];

/** Commands that need this Mac's window, Finder, an editor or its own files:
 *  serve/commands.rs `WINDOW_ONLY`, and Tauri's plugins (`plugin:…`). */
const HERE_ONLY = new Set([
  "show_main_window", "update_tray", "set_dock_icon", "open_board", "browser_open", "browser_place", "browser_go",
  "browser_navigate", "browser_zoom", "browser_close", "browser_find", "browser_poll", "browser_logs",
  "browser_clear_logs", "browser_comment", "snapshot", "pick_shot", "mockup_open", "mockup_place", "mockup_poll", "mockup_pins", "save_moment", "annotate_moment", "moment_screenshot", "moments_dir", "moment_bundle",
  "save_markup", "open_in_editor", "open_in_app", "list_editors", "open_worktree", "keep_awake", "control_reply",
  "automations_report", "automations_kickstart", "automations_status", "automations_log_preview", "watch_files",
  "unwatch_files", "read_preview_bytes", "open_machine", "machine_check",
]);

/** Never routed: the connection to this Mac's own daemon and the app's own state. */
const OWN = new Set(["connect", "start_daemon", "stale_daemon", "restart_daemon", "nebula_status", "install_nebula", "read_desktop_prefs", "write_desktop_prefs", "debug_log"]);

export type Route = { machine: string } | { refuse: string } | null;

/** Every machine the arguments name (null: this Mac), in order. */
function named(cmd: string, args: Record<string, unknown>, index: RouteIndex): (string | null)[] {
  const out: (string | null)[] = [];
  const byId = (id: unknown) => typeof id === "string" && out.push(index.ids.get(id) ?? null);
  const bySession = (ref: unknown) => {
    if (typeof ref === "string") out.push(index.sessions.get(ref) ?? null);
    else if (ref && typeof ref === "object") Object.values(ref).forEach(byId);
  };
  const byPath = (p: unknown) => typeof p === "string" && p.startsWith("/") && out.push(machineOfPath(p, index));

  if (cmd === "send") {
    const req = args.request;
    if (req && typeof req === "object") {
      const body = Object.values(req)[0] as Record<string, unknown> | undefined;
      if (body && typeof body === "object") {
        ID_FIELDS.forEach((f) => byId(body[f]));
        if ("session" in body) bySession(body.session);
      }
    }
    return out;
  }
  // A long paste is saved, and read back, on the machine its thread runs on
  // (pastes.rs): the reply carries the file's path for the agent there to
  // read. The path is in that machine's app folder, which no checkout holds.
  if (cmd === "paste_save" || cmd === "paste_read") {
    byId(args.thread);
    return out;
  }
  // What was carried out for a lead is kept where the lead runs (leadBook.ts).
  // Its limits are kept beside it (leadSharedBook.ts), and that machine's serve
  // acts for it (leadHand.ts).
  if (cmd === "lead_record_read" || cmd === "lead_record_write" || cmd === "lead_hand_state") {
    byId(typeof args.lead === "string" ? args.lead.replace(/-acts$/, "") : args.lead);
    return out;
  }
  // A moment marked here, copied to the machine its task starts on
  // (moments.ts `sendMoment`): it goes where the project is.
  // A thread's team is kept where the thread runs (team/).
  // And its check before done, with the record every copy shares (reviewBook.ts).
  // And its session health: Don't auto-continue (health/).
  // And what you put away of what it asks (tellAway.ts), which your phone goes by.
<<<<<<< HEAD
  // Its next prompts are suggested by its own agent, whose login is there
  // (nextprompts.ts).
  if (cmd === "suggest_prompts" || cmd === "decisions_put_away" || cmd === "team_read" || cmd === "review_record_read" || cmd === "review_record_write") {
=======
  if (cmd === "thread_health" || cmd === "set_thread_health" || cmd === "decisions_put_away" || cmd === "team_read" || cmd === "review_record_read" || cmd === "review_record_write") {
>>>>>>> origin/main
    byId(args.agent);
    return out;
  }
  if (cmd === "receive_moment") {
    byId(args.project);
    return out;
  }
  // The last check before a worktree is removed (cleanup.rs): it's asked
  // where the worktree is. `roots`, the folder it's in, is
  // inside no checkout, which would keep the check on this Mac.
  if (cmd === "cleanup_check") {
    byPath(args.path);
    byPath(args.repo);
    return out;
  }
  if ("session" in args) bySession(args.session);
  if (Array.isArray(args.sessions)) args.sessions.forEach(bySession);
  for (const k of PATH_ARGS) {
    const v = args[k];
    if (Array.isArray(v)) v.forEach(byPath);
    else byPath(v);
  }
  return out;
}

/** Where `cmd` goes: another machine, refused (it only works here and names
 *  another machine's things), or null for this Mac. A command naming things
 *  on more than one machine stays here, where the rest of the app is. */
export function routeOf(cmd: string, args: Record<string, unknown> | undefined, index: RouteIndex): Route {
  if (!args || !index.ids.size || OWN.has(cmd)) return null;
  const machines = named(cmd, args, index);
  const remote = machines.find((m) => m !== null);
  if (!remote) return null;
  if (HERE_ONLY.has(cmd) || cmd.startsWith("plugin:")) {
    return { refuse: `That's on ${remote}: it only works for this Mac's own threads and files.` };
  }
  if (machines.some((m) => m !== remote)) return null;
  return { machine: remote };
}
