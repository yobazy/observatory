// n8n's pipelines as the app's Rust side sends them (src-tauri/src/n8n/,
// S145): kept apart from types.ts, which mirrors nebula's protocol.

/** How an instance is doing: its last read worked, its key was refused, it
 *  can't be reached, or it can't now but earlier data is shown. */
export type N8nHealth = "ok" | "bad_key" | "unreachable" | "stale";

/** One instance as Settings keeps it (n8n.json). Never its key. */
export interface N8nInstance {
  id: string;
  baseUrl: string;
  addedAt: number;
  health: N8nHealth;
  checkedAt: number | null;
}

/** One run. `status` is canceled, crashed, error, new, running, success,
 *  unknown or waiting. */
export interface N8nExecution {
  id: string;
  status: string;
  startedAt: string | null;
  stoppedAt: string | null;
  durationMs: number | null;
  failedNode?: string;
  error?: string;
  retryOf?: string;
}

export interface N8nWorkflow {
  id: string;
  name: string;
  on: boolean;
  hasWebhook: boolean;
  /** Newest first, at most 5. */
  executions: N8nExecution[];
}

/** An instance as last read (`observatory://n8n`, `n8n_snapshot`). */
export interface N8nSnapshot {
  id: string;
  baseUrl: string;
  health: N8nHealth;
  checkedAt: number;
  /** When the workflows shown were read; null before the first good read. */
  readAt: number | null;
  /** When it's tried again, while it can't be reached. */
  retryAt: number | null;
  workflows: N8nWorkflow[];
}
