// What you asked from the pet's box, and what came back (S157): kept until
// you put it away or open it, over a restart too, so an answer is never only
// a bubble that was gone when you looked. The reading and matching here is
// pure; CornerPet.tsx watches the threads.

import type { Words } from "./replyWords.ts";
import { withoutActions } from "./leadActions.ts";
import { changeTo, HOLDS } from "./petWords.ts";
import { answersIn, answerText, DECLINE, onlyAnswers, readCard, replyQuote, typedAnswers } from "./replycard.ts";

export interface Asked {
  agentId: string;
  /** The machine it runs on, by this app's name for it: until that's back its thread isn't here to see. */
  machine?: string | null;
  text: string;
  /** When, in ms. */
  at: number;
  /** The log's last entry when it went; -1 when it couldn't be read. */
  after: number;
  answer?: string;
  /** When the answer was read, in ms. */
  answeredAt?: number;
  /** What it's called over its answer, when `text` is only "1 A". */
  about?: string;
  /** You've asked something since: kept in view until that's answered. */
  past?: boolean;
  /** Its decisions answered so far, by number. */
  given?: Record<number, string>;
  /** The answer this one answers. */
  to?: string;
  /** Its turn ended with nothing found that answers it: the chat has it. */
  missed?: boolean;
  /** Whoever gave it isn't the assistant any more, and it still asked something. */
  retired?: boolean;
  /** Answered, and replied to since: out of sight, but "actually, 1 B" still means it. */
  tucked?: boolean;
  /** Its thread has said something newer: a bare "yes" is to that. */
  later?: boolean;
  /** Its answer is being given anew. */
  redo?: boolean;
  /** The decision of it being changed in words ("no, make that B"). */
  fix?: number;
  /** The decisions your last answer to it gave. */
  just?: number[];
  /** The answer was on show in the box. */
  seen?: boolean;
}

const KEY = "observatory.cornerPet.asked";
/** An answer that hasn't come in this long won't be taken for one. */
const WAIT_MS = 12 * 60 * 60 * 1000;
const MOST = 6;

/** The log clips a long message, so one is known by how it starts. */
const KNOWN_BY = 4_000;
/** How long after an answer what you type is still to who gave it. */
const TALK_MS = 10 * 60_000;

/** Who you're talking with: the thread asked last, while it hasn't answered
 *  or only just has. */
export const talkingWith = (asks: readonly Asked[], now = Date.now()): string | null =>
  asks.filter((a) => !a.past && !a.missed && (!a.answer || now - (a.answeredAt ?? 0) < TALK_MS)).pop()?.agentId ?? null;

/** The decisions of an answer still to be answered here. */
export const openIn = (a: Pick<Asked, "answer" | "given" | "past">) => (a.answer && !a.past ? readCard(a.answer).asks.filter((x) => x.options.length && !a.given?.[x.n]) : []);

/** What `text` picks on `a`'s open decisions, as its thread is told: "1 A" as
 *  you said it, or an option's own words ("yes") when only one decision has them. */
export function pickIn(a: Pick<Asked, "answer" | "given" | "past" | "fix">, text: string, words: Words = true): string | null {
  const asks = openIn(a);
  const to = a.fix ? changeTo(text) : null;
  if (to && asks.some((x) => x.n === a.fix && x.options.some((o) => o.letter === to))) return `${a.fix} ${to}`;
  const { picks, rest } = typedAnswers({ asks }, text, words);
  // Said by letter it goes as you said it; in words, as its letters, as the thread may have said more since.
  if (Object.keys(picks).length) return Object.keys(answersIn(text)).length ? text.trim() : [answerText(picks, "") || text.trim(), rest.trim()].filter(Boolean).join(", ");
  if (words !== true || text.includes("?")) return null;
  const said = plain(text).replace(/ (?:please|thanks|thank you)$/, "");
  if (!said) return null;
  const options = asks.flatMap((a) => a.options.map((o) => ({ n: a.n, letter: o.letter, label: plain(o.label) })));
  const exact = options.filter((o) => o.label === said);
  const fits = exact.length ? exact : HOLDS.test(said) ? [] : options.filter((o) => o.label.startsWith(`${said} `));
  return fits.length === 1 ? `${fits[0].n} ${fits[0].letter}` : null;
}
/** What `text` says to `a` besides its picks. */
export const noteIn = (a: Pick<Asked, "answer" | "given" | "past">, text: string): string => {
  const got = typedAnswers({ asks: openIn(a) }, text);
  return Object.keys(got.picks).length ? got.rest.replace(/^[\s,]*(?:please|thanks|thank you|cheers)[\s.!]*$/i, "").trim() : "";
};

/** The options `text` picks on `a`, by decision: lit as you type them. */
export const pickedIn = (a: Asked, text: string): Record<number, string> => typedAnswers({ asks: openIn(a) }, pickIn(a, text) ?? "", false).picks;

/** Those, in words: "Merge it? Yes". */
export const pickedWords = (a: Asked, picks: Readonly<Record<number, string>>): string =>
  openIn(a)
    .flatMap((x) => (picks[x.n] === DECLINE ? [`${x.text} Declined`] : x.options.filter((o) => o.letter === picks[x.n]).map((o) => `${x.text} ${o.label}`)))
    .join(" · ")
    .replace(/\*\*|`/g, "");

/** Why a bare "1 D", or a "yes" with two to answer, answers nothing up here. */
export function wrongPick(asks: readonly Asked[], text: string): string | null {
  const open = asks.flatMap(openIn);
  if (!open.length || answeredBy(asks, text)) return null;
  if (/^\s*(?:yes|yeah|yep|no|nope)[\s.!]*$/i.test(text)) {
    const newest = [...asks].reverse().find((a) => openIn(a).length);
    const own = newest && !movedOn(asks, newest) ? openIn(newest) : [];
    return own.length > 1 ? `Which one? Say ${own.map((a) => `${a.n} ${a.options[0].letter}`).join(" or ")}` : null;
  }
  if (!onlyAnswers(text)) return null;
  for (const [, n, l] of text.matchAll(/(\d{1,2})\s*([a-z])\b/gi)) {
    const letters = open.filter((a) => a.n === Number(n)).pop()?.options.map((o) => o.letter);
    if (!letters) return `There's no ${n} to answer`;
    if (!letters.includes(l.toUpperCase())) return `${n} has only ${letters.join(" and ")}`;
  }
  return null;
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}'’ ]+/gu, " ").replace(/\s+/g, " ").trim();

/** `a`, marked once its thread's latest reply is another, newer one. */
const later = (a: Asked, reply: { at: number; text?: string } | null | undefined): Asked =>
  !a.later && a.answer && reply?.text && reply.at * 1000 > (a.answeredAt ?? a.at) && withoutActions(reply.text).trim() !== a.answer ? { ...a, later: true } : a;

/** Whether its thread has said more since, here or in its chat, or is about to. */
const movedOn = (asks: readonly Asked[], a: Asked) => !!a.later || asks.some((x) => x !== a && x.agentId === a.agentId && !x.missed && (x.answeredAt ?? x.at) > (a.answeredAt ?? a.at));

/** The asks as their threads have them now: a decision answered in the chat,
 *  or from the phone, isn't up here any more. */
export function settle(asks: readonly Asked[], reply: (agentId: string) => { at: number; text?: string; questions?: readonly { text: string; open: readonly number[] }[] } | null | undefined): Asked[] {
  return asks.map((was) => {
    const a = later(was, reply(was.agentId));
    const open = openIn(a);
    const now = open.length ? reply(a.agentId) : null;
    if (!now || now.at * 1000 <= a.at) return a;
    const left = now.questions?.find((q) => withoutActions(q.text).trim() === a.answer)?.open ?? [];
    const gone = open.filter((x) => !left.includes(x.n));
    return gone.length ? { ...a, given: { ...a.given, ...Object.fromEntries(gone.map((x) => [x.n, ELSEWHERE])) } } : a;
  });
}
/** What stands for an answer given elsewhere. */
const ELSEWHERE = "-";

/** What you answered `a` here, to change: by decision, in words. */
export const answeredHere = (a: Asked): { n: number; text: string }[] =>
  Object.keys(a.given ?? {}).length && a.answer
    ? readCard(a.answer).asks.flatMap((x) => {
        const l = a.given?.[x.n];
        const label = l === DECLINE ? "Declined" : x.options.find((o) => o.letter === l)?.label;
        return label ? [{ n: x.n, text: label.replace(/\*\*|`/g, "") }] : [];
      })
    : [];

const CORRECTS = /^\s*(?:(?:oh|ok|okay)[\s,]+)*(?:actually|sorry|no|wait|i meant?|change|make)\b/i;

/** Once its thread has replied, what you answered goes out of sight; for as
 *  long as you're talking it can still be corrected. */
export const tuck = (list: readonly Asked[], agentId: string, now = Date.now()): Asked[] =>
  list.flatMap((a) => (!a.past || a.agentId !== agentId ? [a] : answeredHere(a).length && now - (a.answeredAt ?? a.at) < TALK_MS ? [{ ...a, tucked: true }] : []));

const lastAsked = (asks: readonly Asked[]) => asks.filter((x) => !x.missed).reduce<Asked | null>((m, x) => (!m || x.at >= m.at ? x : m), null);

/** The answer you've only just given, when `text` changes it with no number
 *  ("no, make that B") and nothing has been asked since that it could be to. */
function justChanged(asks: readonly Asked[], text: string): { a: Asked; n: number } | null {
  const to = changeTo(text);
  const last = to ? lastAsked(asks) : null;
  if (!last?.to || last.answer?.includes("?") || openIn(last).length || Date.now() - last.at > TALK_MS) return null;
  const a = [...asks].reverse().find((x) => x.answer === last.to);
  const n = a?.just?.length === 1 ? a.just[0] : undefined;
  const asked = a && n !== undefined && answeredHere(a).some((x) => x.n === n) ? readCard(a.answer!).asks.find((x) => x.n === n) : undefined;
  return a && n !== undefined && asked?.options.some((o) => o.letter === to) ? { a, n } : null;
}

/** The asks with one you made elsewhere (Quick entry), the box shut: an
 *  answer you haven't seen stays as it is, where the box's own ask would
 *  move it back, having shown it. */
export function heard(asks: readonly Asked[], a: Asked): Asked[] {
  const waits = (x: Asked) => !!x.answer && !x.seen && !x.past && x.at !== a.at;
  const next = withAsk(asks, a);
  return [...asks.flatMap((x) => (waits(x) ? [x] : next.filter((o) => o.at === x.at && o.at !== a.at))), a];
}

/** `asks` with a decision you answered here open again: the one you asked to
 *  change (`again`), or the newest card's that `text` ("1 B") gives anew. */
export function reopened(asks: readonly Asked[], text: string, again: { at: number; n: number } | null): Asked[] {
  const open = (a: Asked, ns: readonly number[]) => asks.map((x) => (x === a ? { ...a, past: false, tucked: false, redo: true, given: Object.fromEntries(Object.entries(a.given ?? {}).filter(([n]) => !ns.includes(Number(n)))) } : x));
  const changing = again && asks.find((a) => a.at === again.at);
  if (changing) return open(changing, [again.n]);
  const ns = Object.keys(answersIn(text)).map(Number);
  const changed = ns.length ? null : justChanged(asks, text);
  if (changed) return open(changed.a, [changed.n]).map((x) => (x.at === changed.a.at ? { ...x, fix: changed.n } : x));
  // "Actually, 1 B" is about what you answered, not a question that's still open.
  const fixed = ns.length && CORRECTS.test(text) ? [...asks].reverse().find((a) => answeredHere(a).some((x) => ns.includes(x.n))) : undefined;
  const newest = fixed ?? (ns.length ? [...asks].reverse().find((a) => openIn(a).some((x) => ns.includes(x.n)) || answeredHere(a).some((x) => ns.includes(x.n))) : undefined);
  const had = newest ? answeredHere(newest).filter((x) => ns.includes(x.n)).map((x) => x.n) : [];
  return newest && had.length ? open(newest, had) : [...asks];
}

/** The answer here that `text` ("1 A") picks from: the newest whose open
 *  decisions offer it, not only the newest. A bare "yes" is for the last
 *  thing its thread said, which only a card that asks can take. */
export const answeredBy = (asks: readonly Asked[], text: string): Asked | null => {
  const open = [...asks].reverse().filter((a) => openIn(a).length).sort((a, b) => Number(!!b.redo) - Number(!!a.redo));
  // "No, make that B" that changes none is for what was asked last, or nobody: never an older question.
  const last = changeTo(text) && !open.some((a) => a.redo) ? lastAsked(asks) : null;
  if (last?.to) return openIn(last).length && pickIn(last, text) ? last : null;
  return open.find((a, i) => pickIn(a, text, i || (!a.redo && movedOn(asks, a)) ? "own" : true)) ?? null;
};

/** Whether what you answered on it can still be corrected, at `now`. */
const fixable = (x: Asked, now: number) => answeredHere(x).length > 0 && now - (x.answeredAt ?? x.at) < TALK_MS;

/** The asks with a new one, which may be `picks` on the answer `on`: the last
 *  answer stays in view, dimmed, until the new one lands. One still waiting,
 *  or with a decision still open, is never dropped for it. */
export function withAsk(asks: readonly Asked[], a: Asked, on?: { asked: Asked; picks: string }): Asked[] {
  const all = !on ? asks : asks.some((x) => x.at === on.asked.at) ? asks.map((x) => (x.at === on.asked.at ? { ...on.asked, redo: false, fix: undefined } : x)) : [on.asked, ...asks];
  const kept = all
    .filter((x) => (!x.past || fixable(x, a.at)) && x.at !== a.at)
    .map((x) => {
      if (!on || x.at !== on.asked.at) return x;
      const { picks } = typedAnswers({ asks: openIn(x) }, on.picks);
      return { ...x, given: { ...x.given, ...picks }, just: Object.keys(picks).map(Number) };
    });
  const last = kept.filter((x) => x.answer).pop();
  // One you answered goes out of sight, but can still be corrected.
  return [...kept.filter((x) => !x.answer || x === last || openIn(x).length || fixable(x, a.at)).map((x) => (x.answer && !openIn(x).length ? { ...x, past: true, ...(x.tucked || x !== last ? { tucked: true } : {}) } : x)), on ? { ...a, to: on.asked.answer } : a];
}

/** Your picks on `asked`'s answer, as its thread should read them: plain while
 *  that's the last thing said there, else naming the reply, so they can't
 *  answer a newer decision. */
export function picksFor(entries: readonly Said[], asked: Pick<Asked, "answer">, picks: string): string {
  const answer = asked.answer ?? "";
  const at = entries.map((e) => e.kind === "claude" && withoutActions(e.text).trim() === answer).lastIndexOf(true);
  const moved = at < 0 || entries.slice(at + 1).some((e) => e.kind === "you" || (e.kind === "claude" && !!e.text.trim()));
  return moved ? `About your reply that starts "${replyQuote(answer)}": ${picks}` : picks;
}

type Said = { n: number; kind: string; text: string; at: number };

/** The answer to `asked` in its thread's log: the last thing said after your
 *  words and before anything else you said. Null until it's there, so the
 *  end of a turn it was busy with isn't taken for it. Your words are found by
 *  their place in the log, as another machine's clock may be off; a session
 *  started over numbers from 0, so there it's by time. */
export function answerTo(entries: readonly Said[], asked: Pick<Asked, "text" | "at" | "after">): string | null {
  const last = entries[entries.length - 1]?.n ?? -1;
  const over = last <= asked.after;
  const from = entries.findIndex((e) => e.kind === "you" && (over || asked.after < 0 ? e.at * 1000 >= asked.at - 5_000 : e.n > asked.after) && e.text.includes(asked.text.slice(0, KNOWN_BY)));
  if (from < 0) return null;
  let said: string | null = null;
  for (const e of entries.slice(from + 1)) {
    if (e.kind === "you") break;
    if (e.kind === "claude" && e.text.trim()) said = e.text.trim();
  }
  return said;
}

/** The ones kept from last time, but for those too old to be answered. */
export function readAsks(raw: string | null, now = Date.now()): Asked[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    return (Array.isArray(list) ? (list as Asked[]) : [])
      .filter((a) => a && typeof a.agentId === "string" && typeof a.text === "string" && typeof a.at === "number" && typeof a.after === "number" && (a.answer || now - a.at < WAIT_MS))
      .slice(-MOST);
  } catch {
    return [];
  }
}

export const loadAsks = (): Asked[] => {
  try {
    return readAsks(localStorage.getItem(KEY));
  } catch {
    return [];
  }
};

export function keepAsks(list: readonly Asked[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MOST)));
  } catch {
    // Kept while the app runs.
  }
}
