// The top lead's and the assistant's chat as a talk between you two
// (LeadTalk.tsx): the log without what the app and other threads put in it,
// so an update doesn't end the decisions you haven't answered, and how many
// of those there are. Free of the app, so its tests run under plain Node.
import { contextShort } from "./moreContext.ts";
import { leadAsksOf } from "./assistant.ts";
import { checkedCommand, isVerdict } from "./leadChecks.ts";
import { withoutActions } from "./leadActions.ts";
import { isOpening, threadQuestion } from "./chatAside.ts";
import { answersIn, answersSaid, answerText, onlyAnswers, readCard, suggested, type Ask } from "./replycard.ts";
import { openDecisions } from "./openDecisions.ts";
import { splitAsks } from "./projectChat.ts";
import { changeIn } from "./stripMenus.ts";
import { splitHeld } from "./leadWake.ts";

type Said = { n: number; kind: string; text: string; at: number };

/** An unanswered decision older than this has been overtaken: a lead's
 *  session runs for weeks. */
export const STALE_S = 3 * 24 * 60 * 60;

const choices = (text: string) => readCard(text).asks.filter((a) => a.options.length);
/** How much a reply waits on you for: its choices, and what it asks in words. */
const asked = (text: string) => choices(text).length + splitAsks(text).asks.length;

/** Your words and what was said to them, in order. What it said to an event
 *  counts too, but for a reply with nothing to decide while one before it
 *  still waits on you: that one stays the latest, unless `updates` are
 *  wanted too. */
export function talkOf<T extends Said>(entries: readonly T[], updates = false): T[] {
  const out: T[] = [];
  let forThread = false;
  for (const e of entries) {
    if (e.kind === "you") {
      // After /clear the first message is yours.
      if (e.n === 0 && isOpening(e.text)) continue;
      forThread = false;
      if (checkedCommand(e.text) !== null) continue;
      // Asked before it answered you, what it says next may be to you.
      if (threadQuestion(e.text)) forThread = out[out.length - 1]?.kind !== "you";
      else {
        const words = splitHeld(e.text.trim()).words.trim();
        if (words && !changeIn(words)) out.push({ ...e, text: words });
      }
    } else if (e.kind === "claude") {
      const text = forThread || isVerdict(e.text) ? "" : withoutActions(e.text);
      if (!text) continue;
      const last = out[out.length - 1];
      if (!updates && last?.kind === "claude" && asked(last.text) && !asked(text)) continue;
      out.push(text === e.text ? e : { ...e, text });
    }
  }
  return out;
}

export type Open = { entry: number; quote: string; asks: Ask[] };

/** The decisions of earlier replies still open: not put away, nor stale. */
export function standingIn(open: readonly Open[], talk: readonly Said[], away: ReadonlySet<number>, now = Date.now()): Open[] {
  const at = new Map(talk.map((e) => [e.n, e.at]));
  return open.filter((o) => !away.has(o.entry) && now / 1000 - (at.get(o.entry) ?? 0) < STALE_S);
}

/** How many decisions and questions in the chat wait on you. */
export function openCount(entries: readonly Said[], away: ReadonlySet<number>, now = Date.now()): number {
  const talk = talkOf(entries);
  const last = talk[talk.length - 1];
  const latest = last?.kind === "claude" ? last : null;
  const earlier = standingIn(openDecisions(talk, latest?.n ?? -1, true), talk, away, now);
  const spoke = talk.map((e) => e.kind).lastIndexOf("you");
  const inWords = talk.slice(spoke + 1).reduce((k, e) => k + splitAsks(e.text).asks.length, 0);
  return earlier.reduce((k, o) => k + o.asks.length, 0) + (latest ? choices(latest.text).length : 0) + inWords;
}

/** The replies whose decisions still wait on you, newest last, and which of
 *  them do: what you've talked about since doesn't close one. */
export function questionsIn(entries: readonly Said[], away: ReadonlySet<number>, now = Date.now()): Question[] {
  const talk = talkOf(entries);
  const last = talk[talk.length - 1];
  const latest = last?.kind === "claude" ? last : null;
  const own = latest ? choices(latest.text) : [];
  return [...standingIn(openDecisions(talk, latest?.n ?? -1, true), talk, away, now), ...(own.length ? [{ entry: latest!.n, asks: own }] : [])].flatMap((o) => {
    const e = entries.find((x) => x.n === o.entry);
    return e ? [{ text: e.text, at: e.at, open: o.asks.map((a) => a.n) }] : [];
  });
}
/** What a chat waits on you for, in one line, and since when (ms); null when
 *  nothing: its open decisions, else what it asks in words. */
export function chatAsks(r: { text: string; at: number; open?: number; questions?: readonly Question[] } | null): { since: number; asks: string } | null {
  if (!r?.open) return null;
  const plain = (s: string) => s.replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
  const its = (r.questions ?? []).flatMap((q) => readCard(q.text).asks.filter((a) => q.open.includes(a.n)));
  const words = its.length < r.open ? splitAsks(r.text).asks.map((text) => ({ text, options: [] })) : [];
  const said = [...its, ...words].map((a) => ({ text: plain(a.text), options: a.options.map((o) => ({ letter: o.letter, label: plain(o.label) })) }));
  return { since: Math.min(r.at, ...(r.questions ?? []).map((q) => q.at)) * 1000, asks: leadAsksOf(said) };
}

export interface Question {
  text: string;
  /** Unix seconds. */
  at: number;
  /** The decisions of it left to answer. */
  open: number[];
}

/** The chat's latest reply to you, as its log has it. */
export function replyIn<T extends Said>(entries: readonly T[]): T | null {
  const n = talkOf(entries, true).filter((e) => e.kind === "claude").pop()?.n;
  return entries.find((e) => e.n === n) ?? null;
}

/** What you've picked on earlier replies, by entry: not sent yet. */
export type Back = Readonly<Record<number, Readonly<Record<number, string>>>>;

/** `back` with decision `n` of reply `entry` answered `letter`, or not any
 *  more when it was. */
export function pickBack(back: Back, entry: number, n: number, letter: string): Back {
  const { [n]: was, ...rest } = back[entry] ?? {};
  return { ...back, [entry]: was === letter ? rest : { ...rest, [n]: letter } };
}

/** Those picks as the lead reads them: a line for each, naming its reply. */
export const backLines = (back: Back, open: readonly Open[]): string =>
  open
    .flatMap((o) => o.asks.flatMap((a) => (back[o.entry]?.[a.n] ? [`About your reply that starts "${o.quote}": ${answerText({ [a.n]: back[o.entry][a.n] }, "")}`] : [])))
    .join("\n");

const NAMED = /^About your reply that starts "(.+)": ([^\n]+)$/;

/** How to answer what's open, by its own numbers: "1 A" said to one that's
 *  answered would change it. */
export const sayHint = (open: readonly Ask[], picks: Readonly<Record<number, string>> = {}): string => {
  const its = open.filter((a) => picks[a.n]);
  if (its.length) return `Tab for its ${its.length > 1 ? "picks" : "pick"} (${its.slice(0, 3).map((a) => `${a.n} ${picks[a.n]}`).join(", ")}${its.length > 3 ? "…" : ""}), or ask anything`;
  return `Say ${open.slice(0, 2).map((a, i) => `${a.n} ${(a.options[i] ?? a.options[0])?.letter ?? "A"}`).join(", ")}, or ask anything`;
};

/** "Go with your picks", as the letters the reply up now recommends. */
export function yourPicks(talk: readonly { kind: string; text: string }[], text: string): string {
  if (!/^\s*(?:(?:ok|okay|yes|yeah|sure|let'?s|i'?ll|please|just)[\s,]+)*(?:(?:go|do|take|use|agree)\s+(?:with\s+)?)?(?:all\s+)?(?:of\s+)?(?:your|its)\s+(?:picks?|recommendations?|suggestions?)[\s.!]*$/i.test(text)) return text;
  const last = [...talk].reverse().find((e) => e.kind === "claude" || e.kind === "you");
  return (last?.kind === "claude" && answerText(suggested(readCard(last.text)), "").replace(/\n/g, ", ")) || text;
}

/** "1 A, 2 B" when the card up now asks only 1: its own part, and the rest for the one before. */
export function acrossCards(talk: readonly { kind: string; text: string }[], text: string): { own: string; rest: string } | null {
  const last = [...talk].reverse().find((e) => e.kind === "claude" || e.kind === "you");
  const own = last?.kind === "claude" ? readCard(last.text).asks.filter((a) => a.options.length) : [];
  if (!own.length || !onlyAnswers(text)) return null;
  const all = Object.entries(answersIn(text));
  const its = all.filter(([n]) => own.some((a) => a.n === Number(n)));
  if (!its.length || its.length === all.length) return null;
  const say = (list: typeof all) => list.map(([n, l]) => `${n} ${l}`).join(", ");
  return { own: say(its), rest: say(all.filter((x) => !its.includes(x))) };
}

/** `lines`, answers read out of what you typed, with your words whole on the last: the lead can tell what they were about. */
export const inYourWords = (lines: string, words: string) => (/\n/.test(words) || words.length > 400 ? null : `${lines}. I said “${words}”`);
const SAID = /^.+?\. I said “(.+)”$/;

/** A message of yours as the chat shows it: those lines said short, the ones
 *  about one reply together. */
export function saidShort(text: string): string {
  const out: string[] = [];
  let last = "";
  for (const line of text.split("\n")) {
    const m = NAMED.exec(line);
    const words = m && SAID.exec(m[2])?.[1];
    if (words) {
      if (m[1] === last) out.pop();
      out.push(`${words} · on “${m[1]}”`);
    } else if (m && m[1] === last) out.push(out.pop()!.replace(` · on “${last}”`, `, ${m[2]} · on “${last}”`));
    else out.push(m ? `${m[2]} · on “${m[1]}”` : (contextShort(line) ?? line));
    last = m?.[1] ?? "";
  }
  return out.join("\n");
}

/** A message of yours taken apart to change it: its answers to the replies
 *  still up (`at`: each one's entry by its quote), and the rest. */
export function takeLines(text: string, at: ReadonlyMap<string, number>): { back: Back; rest: string } {
  const back: Record<number, Record<number, string>> = {};
  const words: string[] = [];
  const rest = text.split("\n").filter((line) => {
    const m = NAMED.exec(line);
    const n = m ? at.get(m[1]) : undefined;
    const said = m && n !== undefined ? answersSaid(m[2]) : {};
    if (n === undefined || !Object.keys(said).length) return true;
    back[n] = { ...back[n], ...said };
    const own = SAID.exec(m![2])?.[1];
    if (own) words.push(own);
    return false;
  });
  return { back, rest: [...words, ...rest].join("\n").trim() };
}

/** The log with what you've sent that it doesn't have yet, so its decisions count as answered. */
export function withSends<T extends Said>(entries: readonly T[], texts: readonly string[], now = Date.now()): (T | Said)[] {
  const n = entries[entries.length - 1]?.n ?? 0;
  return texts.length ? [...entries, ...texts.map((text, i) => ({ n: n + 1 + i, kind: "you", text, at: Math.floor(now / 1000) }))] : [...entries];
}

/** What you sent, until the log has it: your words, the last entry when they
 *  went, and when (ms). */
export interface OnItsWay {
  text: string;
  after: number;
  at: number;
}

/** The log keeps this much of a long message (transcript.rs MAX_PROMPT). */
const CLIPPED = 7_000;

/** What you sent that isn't in the log. By its words and its place in the
 *  log, or in a session that started over, its time. */
export function notLanded(sent: readonly OnItsWay[], entries: readonly Said[] | undefined): OnItsWay[] {
  const same = (words: string, text: string) => words === text || (words.length >= CLIPPED && text.startsWith(words.slice(0, CLIPPED)));
  const mine = (entries ?? []).filter((e) => e.kind === "you").map((e) => ({ ...e, words: splitHeld(e.text.trim()).words.trim() }));
  return sent.filter((m) => !mine.some((e) => (e.n > m.after || e.at * 1000 >= m.at - 5_000) && same(e.words, m.text)));
}
