// Who carries out a lead's instructions: the serve on the lead's own machine
// when it can, with every app closed too, else an open app. This is the pure
// part: what the apps tell that serve (the project cards are theirs alone),
// how it picks between what several of them say, and what the desk says of who
// acts. leadHandRunner.ts wires it to the app, src/headless/ to the serve.
import type { ProjectCard } from "./cards.ts";
import { levelOf } from "./leadLevel.ts";
import type { DesktopPrefs } from "./theme.ts";

/** A lead's project as an app has it: its card, or that its lead was taken
 *  off, and when that last changed there (ms; 0: not since it was first seen). */
export type LeadNote = { projectId: string; at: number } & ({ card: ProjectCard; gone?: undefined } | { gone: string; card?: undefined });

/** Your prefs that a lead's work goes by, wherever it runs. */
export const HAND_PREFS = ["dailyBudget", "weeklyBudget", "dispatchCap", "cleanup", "taskBudget", "trustPreflight", "careDefault", "permissionsDefault", "topLead", "triageOn"] as const;

export interface HandNote {
  client: string;
  /** When it came, by that machine's clock. */
  at: number;
  leads: LeadNote[];
  /** Leads with words of yours waiting in that app for their turn to end. */
  words?: string[];
  /** And when they last changed there. */
  prefs?: Partial<DesktopPrefs>;
  prefsAt?: number;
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

type Known = Record<string, { json: string; at: number; gone?: string }>;

/** What this app tells of its leads, with the time each changed: `known` is
 *  what it told last, and what to keep for the next time. */
export function noteLeads(cards: Record<string, ProjectCard>, known: Known, now: number): { leads: LeadNote[]; known: Known } {
  const leads: LeadNote[] = [];
  const next: Known = {};
  for (const projectId of new Set([...Object.keys(cards), ...Object.keys(known)])) {
    const card = cards[projectId];
    const was = known[projectId];
    if (card?.lead) {
      const json = JSON.stringify(card);
      const at = !was ? 0 : was.json === json ? was.at : now;
      next[projectId] = { json, at };
      leads.push({ projectId, at, card });
    } else if (was) {
      const gone = was.gone ?? (JSON.parse(was.json) as ProjectCard).lead?.agentId ?? "";
      next[projectId] = { json: was.json, at: was.gone === undefined ? now : was.at, gone };
      leads.push({ projectId, at: next[projectId].at, gone });
    }
  }
  return { leads, known: next };
}

/** Each project's lead as the apps have it between them: the last change
 *  wins, then the later-started lead, then the lower level. A lead that isn't
 *  running isn't one. */
export function leadsFrom(notes: readonly HandNote[], agents: Record<string, { archived: boolean } | undefined>): Record<string, { card: ProjectCard; at: number }> {
  const best: Record<string, LeadNote> = {};
  const better = (a: LeadNote, b: LeadNote): boolean => {
    if (a.at !== b.at) return a.at > b.at;
    if (!a.card || !b.card) return !a.card;
    const [x, y] = [a.card.lead!, b.card.lead!];
    return x.agentId !== y.agentId ? x.agentId > y.agentId : levelOf(x) < levelOf(y);
  };
  for (const n of notes.flatMap((x) => x.leads)) {
    const id = n.card ? n.card.lead?.agentId : n.gone;
    if (n.card && (!id || !agents[id] || agents[id].archived)) continue;
    const had = best[n.projectId];
    if (!had || better(n, had)) best[n.projectId] = n;
  }
  return Object.fromEntries(Object.entries(best).flatMap(([p, n]) => (n.card ? [[p, { card: n.card, at: n.at }]] : [])));
}

/** Your prefs as the app that changed them last has them. */
export function prefsFrom(notes: readonly HandNote[]): Partial<DesktopPrefs> {
  const best = notes.filter((n) => n.prefs).sort((a, b) => (b.prefsAt ?? 0) - (a.prefsAt ?? 0) || b.at - a.at)[0];
  return best?.prefs ?? {};
}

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
