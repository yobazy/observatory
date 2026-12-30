// Mirrors of nebula-core's serde shapes (externally tagged enums, snake_case
// status/kind strings). Pinned to nebula v0.45.0, protocol 51.

export type AgentStatus =
  | "fresh"
  | "running"
  | "finished"
  | "needs_feedback"
  | "terminated"
  | "disconnected";

export type AgentKind =
  | "claude"
  | "codex"
  | "cursor"
  | "pi"
  | "muse"
  | "grok"
  | "open_code"
  | "custom";

/** Only an orchestrator row may use nebula's orchestrator-only requests. */
export type AgentRole = "worker" | "orchestrator";

export interface Project {
  id: string;
  name: string;
  repo_path: string;
  sort_order: number;
}

export interface Worktree {
  id: string;
  project_id: string;
  path: string;
  branch: string;
  is_main: boolean;
  sort_order: number;
}

export interface PromptEntry {
  text: string;
  submitted_at: number;
}

export interface Agent {
  id: string;
  worktree_id: string;
  name: string;
  status: AgentStatus;
  archived: boolean;
  archived_at: number;
  unseen: boolean;
  status_changed_at: number;
  kind: AgentKind;
  custom_harness: string | null;
  model: string | null;
  effort: string | null;
  session_id: string | null;
  cloud_session_id: string | null;
  issue_url: string | null;
  role: AgentRole;
  sort_order: number;
  alive: boolean;
  recent_prompts: PromptEntry[];
}

export interface TerminalTab {
  id: string;
  worktree_id: string;
  name: string;
  sort_order: number;
  alive: boolean;
  run_command: string | null;
}

export type SessionRef = { Agent: string } | { Terminal: string };

export type Entity =
  | { Project: Project }
  | { Worktree: Worktree }
  | { Agent: Agent }
  | { Terminal: TerminalTab }
  | { Link: unknown };

export type EntityId =
  | { Project: string }
  | { Worktree: string }
  | { Agent: string }
  | { Terminal: string }
  | { Link: string };

/** One live session's processes, by the one nebula started for it. */
export interface SessionMetrics {
  session: SessionRef;
  pid: number;
  rss_bytes: number;
  procs: number;
  /** An agent started ahead of time, waiting for a new thread to take it. */
  prewarm: { worktree: string; kind: AgentKind; model: string | null } | null;
}

export interface MetricsSnapshot {
  daemon_pid: number;
  daemon_rss_bytes: number;
  system_total_bytes: number;
  sessions: SessionMetrics[];
}

export type ServerEvent =
  /** The answer to GetMetrics. */
  | { Metrics: { req_id: number; snapshot: MetricsSnapshot } }
  | {
      Snapshot: {
        projects: Project[];
        worktrees: Worktree[];
        agents: Agent[];
        terminals: TerminalTab[];
      };
    }
  | { Ack: { req_id: number; created: EntityId | null } }
  | { Error: { req_id: number | null; message: string } }
  | { EntityUpserted: { entity: Entity } }
  | { EntityRemoved: { id: EntityId } }
  | {
      StatusChanged: {
        agent: string;
        status: AgentStatus;
        changed_at: number;
        unseen: boolean;
      };
    }
  | { SessionExited: { session: SessionRef; exit_code: number | null } }
  /** An Attach nebula couldn't honour, and why. */
  | { AttachRefused: { session: SessionRef; message: string } }
  /** `nebula open <file>…` from an agent: files the user asked to see. */
  | { FilesOpened: { agent: string; root: string; paths: string[] } }
  | {
      OutputTail: {
        req_id: number;
        session: SessionRef;
        /** Null when the session has no live PTY. `data` is base64 (daemon.rs).
         *  `cols` and `rows`: the PTY's size, missing from an older server. */
        tail: { cols?: number; rows?: number; end_seq: number; data: string } | null;
      };
    };
// Other events (HelloOk, KittyFlags, FilesOpened, Metrics, …) arrive too and
// fall through the handler unmatched.

export interface PtyChunk {
  session: SessionRef;
  replay: boolean;
  seq: number;
  data: string;
}

export type LinkState =
  | { state: "connecting" }
  | { state: "connected"; daemonPid: number }
  | { state: "disconnected"; reason: string };

export interface AgentPreset {
  name: string;
  kind: AgentKind;
  custom_harness?: string | null;
  model?: string | null;
  effort?: string | null;
  prefix?: string;
  postfix?: string;
  skip_task?: boolean;
}

export function sessionKey(ref: SessionRef): string {
  return "Agent" in ref ? `a:${ref.Agent}` : `t:${ref.Terminal}`;
}

export function sameSession(a: SessionRef | null, b: SessionRef | null): boolean {
  return !!a && !!b && sessionKey(a) === sessionKey(b);
}
