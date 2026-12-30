// Each lead's desk as the app keeps it (leadDesk.ts reads it, leadWake.ts
// decides what's held): the questions and the NOW line, so a transcript that
// has dropped its oldest entries loses none; the lines held for its next
// wake, to show; whether it's been told of the desk; and what it did, for the log.
import { useSyncExternalStore } from "react";
import { EMPTY_DESK, openQuestions, readDesk, type Desk, type DeskEntry, type DeskQuestion, wordingOf } from "./leadDesk.ts";
import { PLAN_NEWS } from "./leadPlanRules.ts";
import { deskRulesLine, RULES_NEWS, TOP_ASKS_NEWS, RULES_VERSION } from "./leadDeskRules.ts";
import { onOtherWindow } from "./ownStorage.ts";

/** One thing the lead did or was told, as its [observatory] line. */
export interface DeskDid {
  /** ms */
  at: number;
  line: string;
  /** The machine that did it. */
  by?: string;
}

export interface DeskRecord {
  desk: Desk;
  /** Held for its next wake, as its shared record last had them
   *  (leadBook.ts): shown here, never sent from here. */
  held: string[];
  did: DeskDid[];
  /** It knows the desk's lines: from its starting prompt, or sent since. */
  told: boolean;
  /** Which telling of them it had (RULES_VERSION); unset is the first. */
  rules?: number;
  /** What you just said to a question, by its wording (wordingOf()), until
   *  the lead's transcript has it. */
  sent: Record<string, { words: string | null; at: number }>;
}

const KEY = "observatory.leadDesk";
const NONE: DeskRecord = { desk: EMPTY_DESK, held: [], did: [], told: false, sent: {} };
const KEEP_DID = 80;

type All = Record<string, DeskRecord>;

function load(): All {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const out: All = {};
    if (!raw || typeof raw !== "object") return out;
    for (const [id, r] of Object.entries(raw as Record<string, Partial<DeskRecord> | null>)) {
      if (!r || typeof r !== "object") continue;
      const questions = Array.isArray(r.desk?.questions)
        ? r.desk.questions.filter((q): q is DeskQuestion => !!q && typeof q.id === "string" && typeof q.text === "string" && Array.isArray(q.options) && Array.isArray(q.seq) && Array.isArray(q.first))
        : [];
      out[id] = {
        desk: { now: r.desk?.now && typeof r.desk.now.text === "string" && Array.isArray(r.desk.now.seq) ? r.desk.now : null, questions },
        // Other copies of the app may have sent what this one kept.
        held: [],
        did: Array.isArray(r.did) ? r.did.filter((d) => d && typeof d.line === "string" && typeof d.at === "number") : [],
        told: r.told === true,
        ...(typeof r.rules === "number" ? { rules: r.rules } : {}),
        sent: r.sent && typeof r.sent === "object" ? r.sent : {},
      };
    }
    return out;
  } catch {
    return {};
  }
}

let all: All | null = null;
const listeners = new Set<() => void>();
const records = () => (all ??= load());

export const deskRecord = (leadId: string): DeskRecord => records()[leadId] ?? NONE;

/** Drop what's in memory and read it from storage again (tests). */
export function reloadDesks() {
  all = load();
  listeners.forEach((l) => l());
}

// Told something in another window: take it up, but for the held lines, which
// are each window's own reading of the lead's record.
onOtherWindow(KEY, () => {
  const held = records();
  all = Object.fromEntries(Object.entries(load()).map(([id, r]) => [id, { ...r, held: held[id]?.held ?? [] }]));
  listeners.forEach((l) => l());
});

function patch(leadId: string, p: Partial<DeskRecord>) {
  all = { ...records(), [leadId]: { ...deskRecord(leadId), ...p } };
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Without storage it lasts until the app quits.
  }
  listeners.forEach((l) => l());
}

/** Read a lead's transcript onto its desk. */
export function noteDesk(leadId: string, entries: readonly DeskEntry[] | null | undefined) {
  if (!entries?.length) return;
  const was = deskRecord(leadId).desk;
  const desk = readDesk(entries, was);
  const { sent } = deskRecord(leadId);
  // Landed in the transcript, or reworded since: the desk says it now.
  const waiting = new Set(openQuestions(desk).filter((q) => !q.unclear).map(wordingOf));
  const left = Object.fromEntries(Object.entries(sent).filter(([k]) => waiting.has(k)));
  if (Object.keys(left).length !== Object.keys(sent).length) patch(leadId, { sent: left });
  if (JSON.stringify(desk) !== JSON.stringify(was)) patch(leadId, { desk });
}

/** The lines held for the lead's next wake, as its record has them now. */
export function showHeld(leadId: string, held: string[]) {
  if (JSON.stringify(deskRecord(leadId).held) !== JSON.stringify(held)) patch(leadId, { held });
}

/** The desk's rules, for a lead that hasn't had them; what changed in them
 *  since, for one that had an earlier telling. */
export function rulesOwed(leadId: string): string[] {
  const r = deskRecord(leadId);
  if (!r.told) return [deskRulesLine()];
  return (r.rules ?? 1) < RULES_VERSION ? [RULES_NEWS, PLAN_NEWS].slice((r.rules ?? 1) - 1) : [];
}
/** How the top lead asks you, for one started before its prompt said. */
export const topAsksOwed = (leadId: string): string[] => (deskRecord(leadId).told ? [] : [TOP_ASKS_NEWS]);
export const rulesTold = (leadId: string, version = RULES_VERSION) => patch(leadId, { told: true, rules: Math.min(version, RULES_VERSION) });

/** This machine's name, for the log. */
let here: () => string | undefined = () => undefined;
export const nameHere = (f: typeof here) => void (here = f);

/** What the lead did, or you answered, for the desk's log. */
export const noteDid = (leadId: string, lines: readonly string[], at = Date.now()) => {
  const by = here();
  // Each has its own time: the same thing done twice is two lines (leadShared.ts).
  if (lines.length) patch(leadId, { did: [...deskRecord(leadId).did, ...lines.map((line, i) => ({ at: at + i, line, ...(by ? { by } : {}) }))].slice(-KEEP_DID) });
};
/** The log as every copy of the app has it between them. */
export const adoptDid = (leadId: string, did: DeskDid[]) => {
  if (JSON.stringify(did) !== JSON.stringify(deskRecord(leadId).did)) patch(leadId, { did });
};

/** A restarted lead takes over the desk: its questions, its log. */
export function handOver(from: string | undefined, to: string) {
  const r = from ? deskRecord(from) : NONE;
  // Its NOW line was the old session's; the new one says its own.
  patch(to, { desk: { now: null, questions: r.desk.questions.filter((q) => !q.listed) }, did: r.did, told: true, rules: RULES_VERSION });
}

/** You said `words` to a question (null: that you don't follow it); undefined
 *  takes it back, when it couldn't be sent. */
export function noteSent(leadId: string, q: DeskQuestion, words: string | null | undefined, at = Date.now()) {
  const { [wordingOf(q)]: _was, ...sent } = deskRecord(leadId).sent;
  patch(leadId, { sent: words === undefined ? sent : { ...sent, [wordingOf(q)]: { words, at } } });
}

/** How long what you said stands in for the transcript: past it, with
 *  nothing queued, it never arrived, and the question is back. */
const SENT_MS = 10 * 60_000;

/** The questions still waiting on you, and what you've just said to the
 *  others. `queued`: something is still in the lead's queue. */
export function waitingOnYou(r: DeskRecord, queued: boolean, now = Date.now()): { open: DeskQuestion[]; sent: { q: DeskQuestion; words: string }[] } {
  const open: DeskQuestion[] = [];
  const sent: { q: DeskQuestion; words: string }[] = [];
  for (const q of openQuestions(r.desk)) {
    const s = r.sent[wordingOf(q)];
    if (!s || (!queued && now - s.at > SENT_MS)) open.push(q);
    else if (s.words === null) open.push({ ...q, unclear: true, onItsWay: true });
    else sent.push({ q, words: s.words });
  }
  return { open, sent };
}

/** The open questions a restarted lead's prompt lists. */
export const standing = (leadId: string | undefined) => (leadId ? openQuestions(deskRecord(leadId).desk).filter((q) => !q.listed) : []);

const watch = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
/** Called on every change to a desk. */
export const onDesks = watch;
export const useDeskRecord = (leadId: string): DeskRecord => useSyncExternalStore(watch, () => deskRecord(leadId));
/** Every lead's, for counts. */
export const useDeskRecords = (): All => useSyncExternalStore(watch, records);
