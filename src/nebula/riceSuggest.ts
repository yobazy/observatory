// Suggest scores (S86): the open ideas with no scores go to the user's agent
// CLI, headless, with each project's card and Reach, and the JSON it sends
// back lands on them as suggested scores (dashed until accepted). This
// module builds the prompt, reads the reply and merges it; riceRunner.ts
// wires that to the app. Pure, so its tests run under Node. Value imports
// name their .ts files for the same reason.
import { isOpen, type Idea } from "./ideaList.ts";
import { extractJson } from "./router.ts";
import { isScored, reachOf, SCALES, snap, type Field, type Rice } from "./rice.ts";

/** Ideas per call, and how much of each idea's words go in. */
export const MAX_IDEAS = 40;
export const MAX_TEXT = 400;
const MAX_CARD = 400;

/** A project as the prompt shows it. */
export interface ScoreProject {
  /** Its repo path; null is Unsorted. */
  repo: string | null;
  name: string;
  /** From its project card, when it has one. */
  description?: string;
  taskKinds?: string[];
  reach: number;
}

export type ScoreReply = { ok: true; scores: Record<string, Rice> } | { ok: false; error: string };

/** The ideas to send: open, and not yet scored (or suggested). */
export function toSuggest(ideas: Idea[]): Idea[] {
  return ideas.filter((i) => isOpen(i) && !isScored(i)).slice(0, MAX_IDEAS);
}

/** Work in motion (S112) as the prompt shows it: a started idea (by its
 *  id) or a thread (by riceMotion.ts's threadKey), its words, and what it was
 *  first asked. */
export interface MovingItem {
  id: string;
  text: string;
  project: string | null;
  prompt?: string | null;
  deadline?: string | null;
}

/** The unscored work in motion to send, in the room the open ideas left. */
export function toSuggestMoving(items: readonly (MovingItem & { score: unknown })[], room: number): MovingItem[] {
  return items
    .filter((m) => !m.score)
    .slice(0, Math.max(0, room))
    .map(({ id, text, project, prompt, deadline }) => ({ id, text, project, prompt, deadline }));
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const scale = (f: Field) => SCALES[f].map((s) => `${s.value} (${s.words})`).join(", ");

/** The prompt for one call: the scales, the projects, then each idea. JSON out, only. */
export function buildScorePrompt(projects: ScoreProject[], ideas: Idea[], moving: readonly MovingItem[] = []): string {
  const nameOf = (repo: string | null) => projects.find((p) => p.repo === repo)?.name ?? (repo === null ? "Unsorted" : repo);
  const L = [
    "You score a solo developer's backlog ideas with RICE, so they can see what's worth their time first. Reply with JSON only: one object, no prose, no code fence.",
    "",
    "Agents do the typing, so Effort is the developer's own time: writing the brief, answering the agent's questions, reviewing and trying the result.",
    "",
    "Scales (use these values only):",
    `- impact: ${scale("impact")}`,
    `- confidence, that it pays off as hoped: ${scale("confidence")}`,
    `- effort: ${scale("effort")}`,
    `- reach, who it helps: ${scale("reach")}. Each project has one already; give reach only when an idea clearly helps a different group than its project's.`,
    "",
    "Projects:",
  ];
  for (const p of projects) {
    L.push(`- ${p.name} (reach ${p.reach})`);
    if (p.description?.trim()) L.push(`  about: ${clip(oneLine(p.description), MAX_CARD)}`);
    if (p.taskKinds?.length) L.push(`  kinds of task: ${p.taskKinds.join(", ")}`);
  }
  L.push(
    "",
    "Rules:",
    "- Every idea below goes in the reply once, by its id.",
    "- Judge by the idea's words and its project. When unsure, lower confidence rather than guess high.",
    "",
    "Reply shape:",
    '{"ideas":[{"id":"<idea id>","impact":1,"confidence":0.8,"effort":0.5}]}',
    "",
    "Ideas:",
  );
  for (const i of ideas) {
    L.push(`- [${i.id}] ${clip(oneLine(i.text), MAX_TEXT)}`);
    L.push(`  project: ${nameOf(i.project)}${i.deadline ? `, due ${i.deadline}` : ""}`);
  }
  if (moving.length) {
    L.push(
      "",
      "Already under way (an agent has started each; score them the same way and put them in the same list, by id). For these, effort is only what's left of the developer's time: answering the agent, reviewing and trying the result.",
    );
    for (const m of moving) {
      L.push(`- [${m.id}] ${clip(oneLine(m.text), MAX_TEXT)}`);
      if (m.prompt?.trim() && oneLine(m.prompt) !== oneLine(m.text)) L.push(`  asked: ${clip(oneLine(m.prompt), MAX_TEXT)}`);
      L.push(`  project: ${nameOf(m.project)}${m.deadline ? `, due ${m.deadline}` : ""}`);
    }
  }
  return L.join("\n");
}

/** A number from the reply: a number, or one written as text ("0.8",
 *  "80%"); a percent read as a fraction. Null for anything else, zero or less. */
function num(v: unknown): number | null {
  let n = NaN;
  if (typeof v === "number") n = v;
  else if (typeof v === "string" && /^\s*\d*\.?\d+\s*%?\s*$/.test(v)) n = parseFloat(v) / (v.includes("%") ? 100 : 1);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The reply's scores per idea, each snapped to its scale's nearest step.
 *  Ids that weren't sent are ignored, and so is a row without a usable
 *  impact, confidence and effort. One error when the reply isn't a JSON
 *  object with an `ideas` list. */
export function parseScoreReply(text: string, sent: string[]): ScoreReply {
  const json = extractJson(text ?? "");
  if (json === null) return { ok: false, error: "The scoring reply had no JSON in it." };
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (e) {
    return { ok: false, error: `The scoring reply wasn't valid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
  const rows = (raw as { ideas?: unknown })?.ideas;
  if (!Array.isArray(rows)) return { ok: false, error: 'The scoring reply had no "ideas" list.' };
  const ids = new Set(sent);
  const scores: Record<string, Rice> = {};
  for (const row of rows) {
    const r = (row ?? {}) as Record<string, unknown>;
    if (typeof r.id !== "string" || !ids.has(r.id)) continue;
    let confidence = num(r.confidence);
    // Some models answer in percent without the sign.
    if (confidence !== null && confidence > 1) confidence /= 100;
    const impact = num(r.impact);
    const effort = num(r.effort);
    if (impact === null || confidence === null || effort === null) continue;
    const reach = num(r.reach);
    scores[r.id] = {
      ...(reach !== null ? { reach: snap("reach", reach) } : {}),
      impact: snap("impact", impact),
      confidence: snap("confidence", confidence),
      effort: snap("effort", effort),
      suggested: true,
    };
  }
  return { ok: true, scores };
}

/** The scores laid on the ideas as they are now, as suggestions. An idea
 *  scored by hand meanwhile, or no longer open, is left alone; a field set
 *  by hand on one still unscored is kept, the rest filled in. A suggested
 *  Reach is kept only where the idea has none of its own and it differs
 *  from its project's. An idea in `moving` (started and still in motion,
 *  S112) takes it as work in motion: its effort goes to `left`, its
 *  estimate kept, while it isn't done. */
export function mergeSuggested(all: Idea[], scores: Record<string, Rice>, projectReach: Record<string, number> | undefined, moving?: ReadonlySet<string>): Idea[] {
  return all.map((i) => {
    const s = scores[i.id];
    if (!s) return i;
    const rice = moving?.has(i.id) && !i.doneAt ? suggestedLeft(i, s, projectReach) : isOpen(i) ? suggestedOver(i, s, projectReach) : null;
    return rice ? { ...i, rice } : i;
  });
}

/** Threads' own scores (S112, by thread id) with the reply's laid on as
 *  work in motion (Effort as `left`); the reply names them by threadKey. */
export function mergeThreadSuggested(
  rec: Record<string, Rice> | undefined,
  scores: Record<string, Rice>,
  projectOf: (threadId: string) => string | null | undefined,
  projectReach: Record<string, number> | undefined,
): Record<string, Rice> {
  const next = { ...rec };
  for (const [key, s] of Object.entries(scores)) {
    if (!key.startsWith("t:")) continue;
    const id = key.slice(2);
    const project = projectOf(id);
    if (project === undefined) continue;
    const rice = suggestedLeft({ project, rice: next[id] }, s, projectReach);
    if (rice) next[id] = rice;
  }
  return next;
}

/** A suggested Reach: only where none is set and it differs from the project's. */
function reachFrom(own: Rice, s: Rice, project: string | null, projectReach: Record<string, number> | undefined): Rice {
  const inherited = reachOf({ project }, projectReach).value;
  const reach = own.reach ?? (s.reach !== undefined && s.reach !== inherited ? s.reach : undefined);
  return reach !== undefined ? { reach } : {};
}

/** A suggestion over what's stored, or null to leave it: scored by hand already. */
function suggestedOver(of: Pick<Idea, "project" | "rice">, s: Rice, projectReach: Record<string, number> | undefined): Rice | null {
  if (isScored(of) && !of.rice?.suggested) return null;
  const own = of.rice?.suggested ? {} : (of.rice ?? {});
  return {
    ...reachFrom(own, s, of.project, projectReach),
    impact: own.impact ?? s.impact,
    confidence: own.confidence ?? s.confidence,
    effort: own.effort ?? s.effort,
    suggested: true,
  };
}

/** The same for work in motion: the reply's effort is what's left, kept as
 *  `left`; an idea's estimate stays. Null once impact, confidence and the
 *  effort left are set by hand. */
function suggestedLeft(of: Pick<Idea, "project" | "rice">, s: Rice, projectReach: Record<string, number> | undefined): Rice | null {
  const r = of.rice ?? {};
  if (!r.suggested && r.impact !== undefined && r.confidence !== undefined && r.left !== undefined) return null;
  const own = r.suggested ? {} : r;
  return {
    ...(r.effort !== undefined ? { effort: r.effort } : {}),
    ...reachFrom(own, s, of.project, projectReach),
    impact: own.impact ?? s.impact,
    confidence: own.confidence ?? s.confidence,
    left: own.left ?? s.effort,
    suggested: true,
  };
}

/** For the browser preview, which has no CLI: a steady made-up score per idea. */
export function previewScoreReply(ideas: Pick<Idea, "id">[]): string {
  const pick = <T>(xs: T[], n: number) => xs[n % xs.length];
  const rows = ideas.map((i, n) => ({
    id: i.id,
    impact: pick([1, 2, 0.5, 3], n),
    confidence: pick([0.8, 1, 0.5], n),
    effort: pick([0.5, 1, 0.25, 2], n),
  }));
  return JSON.stringify({ ideas: rows });
}
