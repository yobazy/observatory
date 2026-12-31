// The strip under the Read view's reply box (ComposerStrip.tsx): the thread's
// permission mode, its model and effort, and how much of its context is
// left, in words. Kept free of the app so its tests run under plain Node.
import { PERMISSION_LABELS, type PermissionLevel } from "./cards.ts";
import type { Gauge } from "./contextGauge.ts";
import { tokens } from "./sessionHealth.ts";

export interface StripInput {
  /** Its project's level (cards.ts projectPermissions); null for a lead,
   *  whose own guard decides (permissions.ts skips leads). */
  level: PermissionLevel | null;
  /** What nebula started it with. */
  model: string | null;
  effort: string | null;
  /** The model its newest request ran on, from its log. */
  ran?: string | null;
  gauge: Gauge | null;
}

export interface StripParts {
  /** "Ask me", "Reviewer approves", "Run free" (`free`: said in the error colour). */
  mode: { word: string; free: boolean } | null;
  /** "Opus 5.5 · high", or "Default model" when nothing says which. */
  model: string;
  /** "62% left", "152k used" when the window isn't known, or none before a request. */
  context: string | null;
}

const LONG = /\[1m\]$/i;
const FAMILY = "opus|sonnet|haiku|fable";
/** claude-opus-5-5, claude-haiku-4-5-20251001, claude-opus-4 */
const NEW_ID = new RegExp(`^claude-(${FAMILY})-(\\d+)(?:-(\\d{1,2}))?(?:-\\d{8})?$`);
/** claude-3-5-sonnet-20241022, the older order */
const OLD_ID = new RegExp(`^claude-(\\d+)(?:-(\\d{1,2}))?-(${FAMILY})(?:-\\d{8})?$`);

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
const set = (x: string | null | undefined) => (x && x.trim() && x.trim() !== "default" ? x.trim() : null);

/** A model id as people say it: "claude-opus-5-5" → "Opus 5.5", "sonnet" →
 *  "Sonnet", "opus[1m]" → "Opus 1M", "gpt-5.5-codex" → "GPT-5.5-Codex".
 *  Anything else as it was given. */
export function modelName(id: string): string {
  const raw = id.trim();
  const long = LONG.test(raw);
  const bare = raw.replace(LONG, "").toLowerCase();
  const tail = long ? " 1M" : "";
  const fresh = NEW_ID.exec(bare);
  if (fresh) return `${cap(fresh[1])} ${fresh[2]}${fresh[3] ? `.${fresh[3]}` : ""}${tail}`;
  const old = OLD_ID.exec(bare);
  if (old) return `${cap(old[3])} ${old[1]}${old[2] ? `.${old[2]}` : ""}${tail}`;
  if (new RegExp(`^(${FAMILY})$`).test(bare)) return `${cap(bare)}${tail}`;
  if (bare.startsWith("gpt-")) return bare.split("-").map((w, i) => (i === 0 ? "GPT" : /^[a-z]/.test(w) ? cap(w) : w)).join("-") + tail;
  const gem = /^gemini-(?:\d+-)?(neon|carbon|helium|hydrogen)-(low|medium|high|xhigh)$/.exec(bare);
  if (gem) return `${cap(gem[1])} (${gem[2] === "xhigh" ? "XHigh" : cap(gem[2])})${tail}`;
  if (bare === "gemini-pro-orchestrator-neon") return `Orchestrator (Neon)${tail}`;
  if (bare === "gemini-pro-orchestrator") return `Orchestrator (Carbon)${tail}`;
  return raw;
}

/** The model it runs on, named: the log's when there is one (it says the
 *  version an alias like "opus" stands for), keeping a 1M window it was
 *  asked for, which the log's id doesn't say. */
function modelWords(model: string | null, ran: string | null | undefined): string | null {
  const asked = set(model);
  const seen = set(ran);
  if (!seen) return asked ? modelName(asked) : null;
  const name = modelName(seen);
  return asked && LONG.test(asked) && !/ 1M$/.test(name) ? `${name} 1M` : name;
}

/** "62% left", from the ring's reading; "152k used" when the window isn't known. */
export function contextWords(g: Gauge | null): string | null {
  if (!g) return null;
  return g.pct === null ? `${tokens(g.used)} used` : `${100 - g.pct}% left`;
}

/** The strip's words, left to right. */
export function stripParts(i: StripInput): StripParts {
  const model = modelWords(i.model, i.ran) ?? "Default model";
  const effort = set(i.effort);
  return {
    mode: i.level ? { word: PERMISSION_LABELS[i.level], free: i.level === "free" } : null,
    model: effort ? `${model} · ${effort}` : model,
    context: contextWords(i.gauge),
  };
}
