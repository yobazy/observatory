// The words and links the Pipelines page and Settings › n8n show for an n8n
// instance (S145). Pure, so its tests run under Node. editorUrl is the one
// place the editor's address is written: it's unverified against a live
// n8n, so it changes here only.
import type { N8nExecution, N8nInstance, N8nSnapshot } from "./n8nTypes.ts";

/** A run in n8n's editor. */
export function editorUrl(base: string, workflowId: string, executionId: string): string {
  return `${base.replace(/\/+$/, "")}/workflow/${encodeURIComponent(workflowId)}/executions/${encodeURIComponent(executionId)}`;
}

/** A workflow in n8n's editor, when the run to open isn't known. */
export function workflowUrl(base: string, workflowId: string): string {
  return `${base.replace(/\/+$/, "")}/workflow/${encodeURIComponent(workflowId)}`;
}

/** `pc.example.ts.net:5678` from its base URL. */
export function hostOf(base: string): string {
  return base.replace(/^[a-z]+:\/\//i, "").split("/")[0];
}

/** A span of time, roughly: "30 s", "4 min", "2 h", "3 days". */
export function spanWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} days`;
}

/** How long ago: "just now" under 5 s, else "30 s ago", "4 min ago". */
export function agoWords(ms: number): string {
  return ms < 5_000 ? "just now" : `${spanWords(ms)} ago`;
}

/** How long a run took: "0.4 s", "4.2 s", "12 s", "1 min 5 s", "1 h 2 min". */
export function durationWords(ms: number): string {
  if (ms < 10_000) return `${(Math.max(0, ms) / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`;
  const m = Math.floor(s / 60);
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

/** "09:14" on a 24-hour clock, else "9:14 AM": the device's clock. */
export function clockOf(d: Date, h24: boolean): string {
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  return h24 ? `${String(h).padStart(2, "0")}:${m}` : `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** When a run started: "today 9:14 AM", "yesterday 6:02 PM", "Dec 12 9:14 AM". */
export function startWords(iso: string | null, now: number, h24: boolean): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return "not started";
  const d = new Date(t);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(new Date(now)) - day(d)) / 86_400_000);
  const when = days === 0 ? "today" : days === 1 ? "yesterday" : `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return `${when} ${clockOf(d, h24)}`;
}

const STATUS_WORDS: Record<string, string> = {
  success: "Succeeded",
  error: "Failed",
  crashed: "Crashed",
  running: "Running",
  waiting: "Waiting",
  new: "Queued",
  canceled: "Canceled",
};

export const statusWord = (status: string) => STATUS_WORDS[status] ?? "Unknown";

/** A run's color: good, bad, under way, or neither. */
export function toneOf(status: string): "ok" | "bad" | "busy" | "idle" {
  if (status === "success") return "ok";
  if (status === "error" || status === "crashed") return "bad";
  if (status === "running" || status === "waiting" || status === "new") return "busy";
  return "idle";
}

/** How long it took, or how long it's been going. */
export function runLength(e: N8nExecution, now: number): string {
  if (e.durationMs != null) return durationWords(e.durationMs);
  const t = e.startedAt ? Date.parse(e.startedAt) : NaN;
  if (toneOf(e.status) === "busy" && !Number.isNaN(t)) return `running ${durationWords(now - t)}`;
  return "";
}

/** A run in one line: "Succeeded · today 9:14 AM · 4.2 s". */
export function runLine(e: N8nExecution, now: number, h24: boolean): string {
  return [statusWord(e.status), startWords(e.startedAt, now, h24), runLength(e, now)].filter(Boolean).join(" · ");
}

/** Where a failed run stopped: "Failed at Fetch feed: The service refused…". */
export function failureLine(e: N8nExecution): string | null {
  if (toneOf(e.status) !== "bad") return null;
  const what = e.status === "crashed" ? "Crashed" : "Failed";
  if (e.failedNode && e.error) return `${what} at ${e.failedNode}: ${e.error}`;
  if (e.failedNode) return `${what} at ${e.failedNode}`;
  if (e.error) return `${what}: ${e.error}`;
  return `${what}, with no details from n8n`;
}

/** The Pipelines page's header line for the instance. */
export function healthLine(s: N8nSnapshot | null, now: number, h24: boolean): string {
  if (!s) return "Reading n8n…";
  const retry = s.retryAt != null ? ` · retrying in ${spanWords(s.retryAt - now)}` : "";
  switch (s.health) {
    case "ok":
      return `Connected · checked ${agoWords(now - s.checkedAt)}`;
    case "bad_key":
      return "Key refused, replace it in Settings";
    case "unreachable":
      return `Can't reach n8n${retry}`;
    case "stale":
      return `Showing ${s.readAt != null ? clockOf(new Date(s.readAt), h24) : "earlier data"}, last read failed${retry}`;
  }
}

/** Settings › n8n's sentence (S134). */
export function settingsLine(inst: N8nInstance | null, s: N8nSnapshot | null, now: number): string {
  if (!inst) return "Not connected to n8n; connect it to see your pipelines.";
  const host = hostOf(inst.baseUrl);
  const health = s?.health ?? inst.health;
  const checked = s?.checkedAt ?? inst.checkedAt;
  const ago = checked != null ? ` · checked ${agoWords(now - checked)}` : "";
  if (health === "bad_key") return `${host} refused the key; replace it below.`;
  if (health === "unreachable") return `Can't reach ${host}${ago}`;
  const n = s && s.readAt != null ? s.workflows.length : null;
  const count = n == null ? "" : ` · ${n} ${n === 1 ? "workflow" : "workflows"}`;
  return `${health === "stale" ? "Last read failed at" : "Connected to"} ${host}${count}${ago}`;
}
