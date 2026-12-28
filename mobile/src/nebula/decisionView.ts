// How the Decisions tab shows its list (Decisions round 1): each option as
// a button, whole, the reply's own picks for one tap, the backlog split into
// what's waiting now and what's older, and the project and machine
// filters. Which threads are listed, and in what order, stays the shared
// rules' (waiting.ts); this only arranges them. Pure, so its tests run
// under Node.
import { ENDS_MARKED, MARKED, suggested, type Card } from "@shared/nebula/replycard";
import { since, triage, type Decision } from "@shared/nebula/waiting";
import { hasForm } from "./replyBlocks";
import { liveAsks, picksLine, type Picks } from "./replyCards";

// Waiting now and Older are shared with the server, which counts the icon.
export { OLDER_MS, triage } from "@shared/nebula/waiting";

/** An option as its button says it, on a Decisions card and in the reader:
 *  the whole of it, however long, without the reply's "(recommended …)" and
 *  markup. You can't pick between two that both end in "…". */
export function optionText(label: string): string {
  return label
    .replace(new RegExp(`\\s*(?:\\*|_)?${MARKED.source}(?:\\*|_)?`, "gi"), "")
    .replace(ENDS_MARKED, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/(^|\s)[*_](\S[^*_]*\S|\S)[*_](?=\s|[.,;:!?]|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .replace(/[\s,;:–—-]+$/, "")
    .trim();
}

/** The words an option's button leaves out, "(recommended — it never blocks
 *  an import)": shown on a long press. */
export const saysMore = (label: string) => (new RegExp(MARKED.source, "i").exec(label)?.[0].length ?? 0) > "(recommended for now)".length;

/** A question as a folded card says it, clamped to two lines: the whole of
 *  it, its line breaks folded, a bold lead ("**Where the note lives.**")
 *  kept bold before the rest, which is often the question itself. */
export function askLine(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim();
}

const unmarked = (s: string) => s.replace(/\*\*|__|`/g, "");

/** A question as a folded card shows it in about `chars` characters (its
 *  lines' worth at the text size in use; Decisions round 3): the whole of
 *  it when it fits; else, when it asks in a sentence ending in "?", the bold
 *  lead and that sentence if they fit, else that sentence alone, so the
 *  clamp never cuts the real question off after the lead; else the whole,
 *  for the clamp to cut. */
export function askFit(text: string, chars: number): string {
  const all = askLine(text);
  if (unmarked(all).length <= chars) return all;
  const lead = /^(\*\*|__)(.+?)\1\s*/.exec(all);
  const rest = lead ? all.slice(lead[0].length) : all;
  const q = rest
    .split(/(?<=[.?!])\s+/)
    .map((x) => x.trim())
    .find((x) => /\?(?:\*\*|__|["”’)])*$/.test(x));
  if (!q || q === all) return all;
  const both = lead ? `${lead[0].trim()} ${q}` : null;
  return both && unmarked(both).length <= chars ? both : q;
}

/** Past this an option is a sentence, not a word or two. */
const ROW_CHARS = 18;

/** Whether a question's options take a row each, the card's width, rather
 *  than sit side by side as chips: once one is long enough to be read. */
export const asRows = (texts: readonly string[]) => texts.some((t) => t.length > ROW_CHARS);

/** About how many characters a question's `lines` hold at `width` points
 *  of text at `scale` (Dynamic Type): its semibold body runs near half an
 *  em a character. */
export const lineChars = (width: number, scale: number, lines: number, size = 16) => Math.max(12, Math.floor(width / (size * scale * 0.52))) * lines - 2;

/** The reply's own picks for its live lettered decisions, and whether they
 *  answer the whole card: every decision it asks has one, and none asks
 *  something only words answer. Only then may one tap send them. */
export function recommendedOf(card: Card): { picks: Picks; complete: boolean } {
  const live = liveAsks(card);
  const rec = suggested(card);
  const picks: Picks = {};
  for (const a of live) if (rec[a.n]) picks[a.n] = rec[a.n];
  const open = card.asks.filter((a) => !a.superseded);
  const complete = live.length > 0 && live.length === open.length && live.every((a) => picks[a.n]) && !hasForm(card);
  return { picks, complete };
}

/** "Put away everything older than a day". */
export const DAY_MS = 24 * 3600_000;

const waitedMs = (d: Decision, now: number) => now - since(d.w);

/** Which cards stay in Waiting now at the next cut though they've waited
 *  longer (Decisions round 3): those in it at the last cut (`cut`, with
 *  `stay`) that you have your hand on (`handOn`: tapped, held, Sending or
 *  Not sent). Only staying: a card in Older never moves up because of a
 *  tap, and nothing moves between cuts. */
export function nextStay(list: readonly Decision[], cut: number, stay: ReadonlySet<string>, handOn: (d: Decision) => boolean): Set<string> {
  return new Set(
    triage(list, cut, (d) => stay.has(d.id))
      .fresh.filter((d) => !d.w.prompt && handOn(d))
      .map((d) => d.id),
  );
}

/** The cards "Put away older than a day" takes: not prompts, which hold
 *  up a turn in a terminal. */
export const olderThanDay = (list: readonly Decision[], now: number) => list.filter((d) => !d.w.prompt && waitedMs(d, now) > DAY_MS);

export interface Filter {
  /** A project's name, as its chip says it. */
  project: string | null;
  hostId: string | null;
}

export const NO_FILTER: Filter = { project: null, hostId: null };

/** What the chips read of a row: its machine. Tasks (S96) use them too. */
type OnMachine = { hostId: string; hostName: string };

export interface Facet {
  key: string;
  label: string;
  count: number;
}

/** The chips over the list: each project and each machine with how many
 *  wait there, most first; none of a kind when there's only one. `nameOf`
 *  is a decision's project name as the app groups projects. */
export function facetsOf<T extends OnMachine>(list: readonly T[], nameOf: (d: T) => string | null): { projects: Facet[]; machines: Facet[] } {
  const count = (pairs: [string, string][]) => {
    const m = new Map<string, Facet>();
    for (const [key, label] of pairs) {
      const f = m.get(key) ?? { key, label, count: 0 };
      f.count++;
      m.set(key, f);
    }
    const out = [...m.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return out.length > 1 ? out : [];
  };
  return {
    projects: count(list.flatMap((d) => { const n = nameOf(d); return n ? [[n, n] as [string, string]] : []; })),
    machines: count(list.map((d) => [d.hostId, d.hostName] as [string, string])),
  };
}

/** The decisions a filter keeps. */
export const filtered = <T extends OnMachine>(list: readonly T[], f: Filter, nameOf: (d: T) => string | null) =>
  list.filter((d) => (!f.project || nameOf(d) === f.project) && (!f.hostId || d.hostId === f.hostId));

/** The chips over the list and what they show: the machines from the whole
 *  list, the projects from the machine chosen (so a project chip never
 *  leads to nothing), and a choice whose chip has gone let go. */
export function facetsFor<T extends OnMachine>(list: readonly T[], f: Filter, nameOf: (d: T) => string | null): { machines: Facet[]; projects: Facet[]; live: Filter; shown: T[] } {
  const { machines } = facetsOf(list, nameOf);
  const hostId = f.hostId && machines.some((m) => m.key === f.hostId) ? f.hostId : null;
  const { projects } = facetsOf(filtered(list, { project: null, hostId }, nameOf), nameOf);
  const project = f.project && projects.some((p) => p.key === f.project) ? f.project : null;
  const live = { project, hostId };
  return { machines, projects, live, shown: filtered(list, live, nameOf) };
}

/** How far a card goes before letting go acts on it, in points. */
export const SWIPE = 110;

/** How far back it has to come, once past SWIPE, before letting go no longer
 *  acts: a finger resting near the line is never the difference. */
const SWIPE_BACK = 28;

export type Side = "left" | "right";

/** What letting go now would do, by how far the card is, `was` before this
 *  move. It buzzes as this turns to a side, and only then, and letting go
 *  does what it last said. Right only when the card has an answer to send. */
export function swipeSide(was: Side | null, dx: number, canRight: boolean): Side | null {
  "worklet";
  const side = dx < 0 ? "left" : "right";
  if (side === "right" && !canRight) return null;
  return Math.abs(dx) > (was === side ? SWIPE - SWIPE_BACK : SWIPE) ? side : null;
}

/** What letting go of a swipe does: what it had come to (swipeSide), or a
 *  flick that has gone half of SWIPE (a flick alone, as a scroll can start,
 *  does nothing). */
export function swipeAct(side: Side | null, dx: number, vx: number, canRight: boolean): Side | null {
  "worklet";
  if (side) return side;
  if (vx < -0.9 && dx < -SWIPE / 2) return "left";
  if (canRight && vx > 0.9 && dx > SWIPE / 2) return "right";
  return null;
}

/** "1 A · 2 B" as a screen reader says it: "1 A, 2 B". */
const spoken = (line: string) => line.replace(/ · /g, ", ");

/** A card's one main button, saying what it sends (Decisions round 2):
 *  your picks ("Send 1 A · 2 B"), else the reply's when they answer it all
 *  ("Send ★ 1 A · 2 C", held with Undo), else "Use its 2 picks" when they
 *  answer some, else Send for a note alone; null when there's nothing. */
export function mainOf(
  card: Card,
  picks: Picks,
  note: boolean,
  /** The forms and lists that go along, by name. */
  names: readonly string[] = [],
): { kind: "send" | "hold" | "fill"; label: string; a11y: string; picks: Picks } | null {
  const line = [picksLine(picks), ...names].filter(Boolean).join(" · ");
  const plus = note ? " + note" : "";
  const withNote = note ? " with your note" : "";
  if (line) return { kind: "send", label: `Send ${line}${plus}`, a11y: `Send ${spoken(line)}${withNote}`, picks };
  const rec = recommendedOf(card);
  const recLine = picksLine(rec.picks);
  if (rec.complete) return { kind: "hold", label: `Send ★ ${recLine}${plus}`, a11y: `Send its picks: ${spoken(recLine)}${withNote}`, picks: rec.picks };
  const n = Object.keys(rec.picks).length;
  const of = card.asks.filter((a) => !a.superseded).length;
  if (n) return { kind: "fill", label: n === 1 ? "Use its ★ pick" : `Use its ${n} ★ picks`, a11y: `Pick its choices for ${n} of ${of} decisions, without sending: ${spoken(recLine)}`, picks: rec.picks };
  return note ? { kind: "send", label: "Send", a11y: "Send your note", picks } : null;
}
