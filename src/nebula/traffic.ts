// The traffic log (S39): every ask, answer, update and handoff between
// agents, one JSON object per line in traffic.log (traffic.rs). The scope
// guard writes the asks, sends and spawns it lets through; the app writes
// the lead lines it sends with enqueue(), the top lead's hand-downs and the
// map's handoffs (S38, through logHandoff()). The Rust side cleans each
// line's text (no tokens, 200 characters) and trims the file. Reading is
// traffic_read(limit), then parseTraffic() and trafficRecent(). The map
// reads it while it's open; nothing else polls it. Kept free of the app so
// its tests run under plain Node.
import { deliver, type LeadQueue } from "./lead.ts";

export type TrafficKind = "ask" | "answer" | "send" | "spawn" | "update" | "handoff";
const KINDS: readonly string[] = ["ask", "answer", "send", "spawn", "update", "handoff"];

/** One line of the log. `from` and `to` are agent ids (a spawn's `to` is
 *  the project it starts in, and a name the guard couldn't place stays a
 *  name); `at` is milliseconds since 1970. */
export interface TrafficEntry {
  at: number;
  from: string;
  to: string;
  kind: TrafficKind;
  text: string;
}

/** What the app writes; the Rust side stamps the time. */
export type TrafficWrite = (e: Omit<TrafficEntry, "at">) => Promise<unknown>;

/** The log's lines as entries, oldest first. A line that isn't a whole
 *  entry (cut off, hand-edited, an older shape) is skipped. */
export function parseTraffic(lines: readonly string[]): TrafficEntry[] {
  const out: TrafficEntry[] = [];
  for (const raw of lines) {
    let v: unknown;
    try {
      v = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    const at = typeof o.at === "string" ? Date.parse(o.at) : NaN;
    if (!Number.isFinite(at)) continue;
    if (typeof o.from !== "string" || !o.from || typeof o.to !== "string" || !o.to) continue;
    if (typeof o.kind !== "string" || !KINDS.includes(o.kind)) continue;
    out.push({ at, from: o.from, to: o.to, kind: o.kind as TrafficKind, text: typeof o.text === "string" ? o.text : "" });
  }
  return out;
}

/** The entries from the last `minutes` before `now`, in the order given.
 *  One stamped a little after `now` (another clock) still counts. */
export function trafficRecent(entries: readonly TrafficEntry[], now: number, minutes: number): TrafficEntry[] {
  const since = now - minutes * 60_000;
  return entries.filter((e) => e.at >= since);
}

/** The log's last `limit` entries, oldest first; the browser mock's own. */
export async function readTraffic(limit = 200): Promise<TrafficEntry[]> {
  const { isPreview } = await import("./client");
  if (isPreview()) return (await import("./mock")).mockTraffic().slice(-limit);
  const { invoke } = await import("@tauri-apps/api/core");
  return parseTraffic(await invoke<string[]>("traffic_read", { limit }));
}

/** Write one entry. A log that can't be written never stops what sent it,
 *  so a failure is only noted in the console. */
export const writeTraffic: TrafficWrite = async (e) => {
  try {
    const { isPreview } = await import("./client");
    if (isPreview()) return;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("traffic_write", { ...e });
  } catch (err) {
    console.warn("Couldn't write the traffic log:", err);
  }
};

/** deliver() for lead lines that are each about a thread: sends them to
 *  lead `to` (batched as deliver() batches them), then logs one `update`
 *  per line, from the thread it's about to the lead. A line with no `from`
 *  (one held earlier, the app's own) isn't logged. */
export async function deliverLogged(
  to: string,
  items: readonly { from: string | null; line: string }[],
  q: LeadQueue,
  write: TrafficWrite = writeTraffic,
): Promise<"sent" | "queued" | "added" | null> {
  const how = await deliver(
    items.map((i) => i.line),
    q,
  );
  if (how) await Promise.all(items.flatMap((i) => (i.from === null ? [] : [write({ from: i.from, to, kind: "update", text: i.line })])));
  return how;
}

/** Log a handoff: the top lead passing work to a project's lead (S26), or a
 *  thread dropped on another project's lead on the map (S38). */
export function logHandoff(h: { from: string; to: string; text: string }, write: TrafficWrite = writeTraffic) {
  return write({ ...h, kind: "handoff" });
}
