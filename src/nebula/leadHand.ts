// Who carries out a lead's instructions: the serve on the lead's own machine
// when it can, with every app closed too, else an open app. This is the pure
// part: what the apps tell that serve (the project cards are theirs alone),
// how it picks between what several of them say, and what the desk says of who
// acts. leadHandNote.ts wires it to the app, src/headless/ to the serve.
import { toldReport, type Elsewhere, type SpentRow } from "./budgetSpend.ts";
import type { ProjectCard } from "./cards.ts";
import { levelOf } from "./leadLevel.ts";
import type { DesktopPrefs } from "./theme.ts";

/** A lead's project as an app has it: its card, or that its lead was taken
 *  off, and when that last changed there (ms; 0: not since it was first
 *  seen). `ats`: the same for each of the card's fields. `limits`: the card
 *  that's left, which still limits what the lead started. */
export type LeadNote = { projectId: string; at: number; ats?: Record<string, number> } & ({ card: ProjectCard; gone?: undefined } | { gone: string; card?: undefined; limits?: Partial<ProjectCard> });

/** Your prefs that a lead's work goes by, wherever it runs. */
export const HAND_PREFS = ["dailyBudget", "weeklyBudget", "dispatchCap", "taskBudget", "trustPreflight", "careDefault", "permissionsDefault", "topLead", "triageOn", "reviewOn", "reviewCommand", "careLevels"] as const;

export interface HandNote {
  client: string;
  /** When it came, by that machine's clock. */
  at: number;
  leads: LeadNote[];
  /** Leads with words of yours waiting in that app for their turn to end. */
  words?: string[];
  /** And when each last changed there. */
  prefs?: Partial<DesktopPrefs>;
  prefsAt?: Record<string, number>;
  /** What was spent on the machines other than this one (budgetSpend.ts).
   *  Left out, the machine keeps what it was last told (lead_hand/store.rs). */
  spent?: SpentRow[];
  /** When each lead's level last changed there (Unix seconds). */
  levelAt?: Record<string, number>;
}

/** What a machine says of its serve's hand (lead_hand.rs). */
export interface Hand {
  name: string;
  /** Its switch in Settings › Machines. */
  on: boolean;
  running: boolean;
  /** The leads it acts for, and the level it goes by for each. */
  leads: string[];
  levels?: Record<string, number>;
  /** When it began, and when it was last seen acting (ms). */
  since: number | null;
  seen: number | null;
  /** Why it isn't running, when it should be. */
  why: string | null;
}

/** Whether an app leaves a lead to its machine's serve. */
export const mayAct = (h: Hand | null | undefined, leadId: string): boolean => !!h && h.on && h.running && h.leads.includes(leadId);

/** When each field last changed in an app, and to what ("": it has none). */
export type Stamps = Record<string, { json: string; at: number }>;
type Known = Record<string, { fields: Stamps; at: number; gone?: string }>;

/** `now`: what has another value than last time. The first look has no times. */
export function stamp(o: Record<string, unknown>, was: Stamps | undefined, now: number): Stamps {
  const out: Stamps = {};
  for (const k of new Set([...Object.keys(o), ...Object.keys(was ?? {})])) {
    const json = o[k] === undefined ? "" : JSON.stringify(o[k]);
    out[k] = was?.[k]?.json === json ? was[k] : { json, at: was ? now : 0 };
  }
  return out;
}
/** Stamps from before `keys` were told at all: each as it is now, with no
 *  time, so being told for the first time isn't taken for a change just made. */
export function untimed(was: Stamps, o: Record<string, unknown>, keys: readonly string[]): Stamps {
  const out = { ...was };
  for (const k of keys) if (!out[k]) out[k] = { json: o[k] === undefined ? "" : JSON.stringify(o[k]), at: 0 };
  return out;
}
export const times = (s: Stamps): Record<string, number> => Object.fromEntries(Object.entries(s).map(([k, x]) => [k, x.at]));

/** How far a value lets a lead go, for those that limit it: of two with no
 *  telling which is newer, the one that lets it do less counts. */
function reach(field: string, v: unknown): number | null {
  if (field === "lead.level") return levelOf({ level: v });
  if (field === "leadDecides") return v ? 1 : 0;
  // Not limits: a check that some app of yours has on is on, and a reviewer you set is the one to run.
  if (field === "reviewOn" || field === "reviewCommand") return v ? 0 : 1;
  if (["lead.maxTasks", "concurrency", "dailyBudget", "weeklyBudget", "taskBudget", "dispatchCap"].includes(field)) return typeof v === "number" && v > 0 ? v : Infinity;
  return null;
}
type Said = { o: Record<string, unknown>; at: (field: string) => number }; // -1: it never had one
/** One of several apps' words on the same thing: each field as it was changed
 *  last, so an app that's behind on one doesn't undo it by changing another.
 *  Between equals, the first one's. */
function together(all: readonly Said[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of new Set(all.flatMap((x) => Object.keys(x.o)))) {
    const best = all.reduce((a, b) => {
      const [x, y] = [a.at(k), b.at(k)];
      if (x !== y) return y > x ? b : a;
      const [r, q] = [reach(k, a.o[k]), reach(k, b.o[k])];
      return r !== null && q !== null ? (q < r ? b : a) : a.o[k] === undefined ? b : a;
    });
    if (best.o[k] !== undefined) out[k] = best.o[k];
  }
  return out;
}

/** A card with its lead's fields beside its own. */
function flat({ lead, ...card }: Partial<ProjectCard>): Record<string, unknown> {
  if (!lead) return card;
  const { acts: _old, ...l } = lead;
  return { ...card, ...Object.fromEntries(Object.entries({ ...l, level: levelOf(lead) }).map(([k, v]) => [`lead.${k}`, v])) };
}
function whole(o: Record<string, unknown>): ProjectCard {
  const own = Object.entries(o).filter(([k]) => !k.startsWith("lead."));
  return { ...Object.fromEntries(own), lead: Object.fromEntries(Object.entries(o).flatMap(([k, v]) => (k.startsWith("lead.") ? [[k.slice(5), v]] : []))) } as unknown as ProjectCard;
}

/** What this app tells of its leads, with the time each thing changed:
 *  `known` is what it told last, and what to keep for the next time.
 *  `levels`: when each lead's level was picked, where that's known (ms).
 *  `first`: it never looked before, so a card may be older than others' word. */
export function noteLeads(cards: Record<string, ProjectCard>, known: Known, now: number, levels: Record<string, { at: number }> = {}, first = !Object.keys(known).length): { leads: LeadNote[]; known: Known } {
  const leads: LeadNote[] = [];
  const next: Known = {};
  for (const projectId of new Set([...Object.keys(cards), ...Object.keys(known)])) {
    const card = cards[projectId];
    const was = known[projectId];
    if (card?.lead) {
      const fields = stamp(flat(card), was && was.gone === undefined ? was.fields : was || !first ? {} : undefined, now);
      const ats = times(fields);
      const picked = levels[card.lead.agentId]?.at;
      if (picked) ats["lead.level"] = picked;
      const at = Math.max(...Object.values(ats));
      next[projectId] = { fields, at };
      leads.push({ projectId, at, ats, card });
    } else if (was) {
      const gone = was.gone ?? (JSON.parse(was.fields["lead.agentId"]?.json || '""') as string);
      const own = was.gone === undefined ? Object.fromEntries(Object.entries(was.fields).filter(([k]) => !k.startsWith("lead."))) : was.fields;
      const fields = stamp(flat(card ?? {}), own, now);
      next[projectId] = { fields, at: was.gone === undefined ? now : was.at, gone };
      leads.push({ projectId, at: next[projectId].at, gone, ats: times(fields), ...(card ? { limits: card } : {}) });
    }
  }
  return { leads, known: next };
}

/** Each project's lead as the apps have it between them: the last picked
 *  wins, then the later-started one, then the lower level; the rest of its
 *  card field by field. A lead that isn't running isn't one. */
export function leadsFrom(notes: readonly HandNote[], agents: Record<string, { archived: boolean } | undefined>): Record<string, { card: ProjectCard; at: number; levelAt: number }> {
  const best: Record<string, LeadNote> = {};
  const since = (n: LeadNote) => (n.card ? (n.ats?.["lead.agentId"] ?? n.at) : n.at);
  const better = (a: LeadNote, b: LeadNote): boolean => {
    if (since(a) !== since(b)) return since(a) > since(b);
    if (!a.card || !b.card) return !a.card;
    const [x, y] = [a.card.lead!, b.card.lead!];
    return x.agentId !== y.agentId ? x.agentId > y.agentId : levelOf(x) < levelOf(y);
  };
  const all = notes.flatMap((x) => x.leads);
  for (const n of all) {
    const id = n.card ? n.card.lead?.agentId : n.gone;
    if (n.card && (!id || !agents[id] || agents[id].archived)) continue;
    const had = best[n.projectId];
    if (!had || better(n, had)) best[n.projectId] = n;
  }
  return Object.fromEntries(
    Object.entries(best).flatMap(([p, n]) => {
      if (!n.card) return [];
      const same = all.filter((x) => x !== n && x.projectId === p && x.card?.lead?.agentId === n.card!.lead!.agentId);
      const said = [n, ...same].map((x): Said => ({ o: flat(x.card!), at: (k) => (x.ats ? (x.ats[k] ?? -1) : x.at) }));
      return [[p, { card: whole(together(said)), at: n.at, levelAt: Math.max(...said.map((x) => x.at("lead.level"))) }]];
    }),
  );
}

/** What limits a project whether or not it has a lead now. */
export function limitsFrom(notes: readonly HandNote[], projectId: string): ProjectCard | null {
  const all = notes.flatMap((x) => x.leads).filter((n) => n.projectId === projectId);
  if (!all.length) return null;
  const { lead: _none, ...card } = whole(together(all.map((n): Said => ({ o: flat(n.card ?? n.limits ?? {}), at: (k) => (n.ats ? (n.ats[k] ?? -1) : n.at) }))));
  return card as ProjectCard;
}

/** Your prefs, each as the app that changed it last has it. Threads' care
 *  levels are each app's own marks, so they're put together: a thread
 *  marked in two has the level of the app that marked one last. */
export function prefsFrom(notes: readonly HandNote[]): Partial<DesktopPrefs> {
  const said = notes.filter((n) => n.prefs).sort((a, b) => b.at - a.at);
  const prefs: Partial<DesktopPrefs> = together(said.map((n): Said => ({ o: n.prefs as Record<string, unknown>, at: (k) => n.prefsAt?.[k] ?? -1 })));
  const marks = said.filter((n) => n.prefs!.careLevels).sort((a, b) => (a.prefsAt?.careLevels ?? -1) - (b.prefsAt?.careLevels ?? -1) || a.at - b.at);
  return marks.length ? { ...prefs, careLevels: Object.assign({}, ...marks.map((n) => n.prefs!.careLevels)) } : prefs;
}

/** What each app said was spent elsewhere, for the budgets. Two apps on one
 *  Mac say the same threads' hours, which count once (usageData.ts). */
export const spentFrom = (notes: readonly HandNote[]): Record<string, Elsewhere> =>
  Object.fromEntries(notes.flatMap((n) => (n.spent?.length ? [[n.client, { report: toldReport(n.spent), at: n.at, error: null, told: true as const }]] : [])));

/** How long words waiting in an app that's no longer heard from still hold its lead. */
const WORDS_MS = 24 * 60 * 60_000;
export const wordsWaiting = (notes: readonly HandNote[], leadId: string, now: number): boolean => notes.some((n) => now - n.at < WORDS_MS && !!n.words?.includes(leadId));

/** What the desk goes by. */
export interface HandFacts {
  leadId: string;
  /** This machine's name, and the lead's. */
  here: string;
  machine: string;
  reach: boolean;
  /** This app acts for it now. */
  mine: boolean;
  hand: Hand | null;
  /** Whoever last held the lead (leadRecord.ts). */
  holder: { copy: string; at: number } | null;
  /** Its lines wait for words of yours. */
  waits: boolean;
}

/** A copy that hasn't said it's there for this long isn't. */
const HELD_MS = 60_000;

/** The desk's line on who carries out what the lead asks for. */
export function handWords(f: HandFacts, now: number, time: (ms: number) => string): { text: string; trouble: boolean } {
  const { hand, holder } = f;
  const away = f.machine !== f.here;
  if (!f.reach) return { text: `${f.machine} can't be reached${hand?.seen ? ` since ${time(hand.seen)}` : ""}, so this app can't act for the lead or see whether ${f.machine} does`, trouble: true };
  if (f.waits) return { text: "Its instructions wait: a message of yours hasn't reached it yet", trouble: true };
  if (mayAct(hand, f.leadId)) return { text: `${f.machine} carries out this lead's instructions, with ${away ? "your Mac asleep" : "this app closed"} too`, trouble: false };
  if (f.mine) {
    const why = away && hand?.on && hand.why ? ` (${f.machine} can't: ${hand.why})` : "";
    return { text: `${f.here} carries out this lead's instructions, only while Observatory is open${away ? " here" : ""}${why}`, trouble: false };
  }
  if (holder && Math.abs(now - holder.at) < HELD_MS) return { text: "Another copy of Observatory carries out this lead's instructions", trouble: false };
  const last = Math.max(holder?.at ?? 0, hand?.seen ?? 0);
  const why = hand && !hand.on ? `it's turned off for ${f.machine} in Settings › Machines` : hand?.why;
  return { text: `Nothing is carrying out this lead's instructions${last ? ` since ${time(last)}` : ""}${why ? `: ${why}` : ""}. They wait until Observatory opens on your Mac`, trouble: true };
}
