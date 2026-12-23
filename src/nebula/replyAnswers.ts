// Answers by letter, as a message gives them ("1 A, 2 B"), typed or dictated,
// and what it says besides. Read on their own here; replycard.ts knows what
// a card asks, and replyWords.ts reads the ones given in words.
import { plainly } from "./replyWords.ts";

/** What Decline answers a decision with, as a written-in answer: "2: decline". */
export const DECLINE = "decline";

/** All of it taken back, in a sentence of its own. */
export const THEN_NOT = /^\s*[.!]\s*(?:(?:actually|no|oh|hmm|wait)[\s,]+)*(?:never ?mind|forget (?:it|that)|scratch that|cancel(?: that| it)?|no(?: way| wait)?|nope|never|stop|wait|hold (?:on|off)|hang on|not yet|let me (?!know\b)[^.!?\n]*|on second thoughts?|i have (?:some )?doubts)[\s.!]*$/i;

export const SPOKEN = ["one", "two", "three", "four", "five", "six"];

/** "Ok, 1 A", "let's go with 1 A", "actually, 1 B": said before the answers, and no part of them. */
export const OPENER = /^\s*(?:(?:(?:please|ok|okay|yes|yeah|yep|no|sure|alright|so|um|uh|actually|sorry|wait|oops|correction|i mean[t]?|on second thoughts?|i(?:['’]ve)? changed my mind|great|good|perfect|cool|thanks|thank you|i think|definitely|my answers?(?: is| are)?|(?:i'?d|i would|i'?ll|let'?s) say|change|i want|make(?: that| it)?|(?:let'?s |i'?d |i would |i'?ll |i )?(?:go with|go for|do|pick|take|choose))\b[,.!]?\s+)){0,5}/i;

/** What goes on after one answer, and doesn't question it: "1 A but only the EU". */
export const GOES_ON = /^(?:$|[.!]\s*|[,;]\s+(?!or\b)|(?:[-–—]|but|and|with|only|just|for|then|please|because|since|if|when|unless|except|instead|thanks|sounds good|looks good|is fine|works|by|before|after|until|today|tonight|tomorrow|first|again|now|too(?=\s*(?:$|[.,;!]))|as well|go ahead|go for it|do it|both|on both|right away|asap|immediately|soon|next|using|via|also|plus|so|to|in|on|at|from|once|while|like|i think|i guess|as|my friend|man|mate|let'?s go|go|all good|nice|obviously|right|cool|great|perfect|done|that'?s (?:it|all))(?![\w'’]))/i;

/** "A for 1, B for 2", and nothing else. */
const LETTER_FIRST = /^\s*(?:please\s+)?(?:(?:option\s+)?[a-z]\s+(?:for|on)\s+(?:\d+|one|two|three|four|five|six)\b[\s,.;&]*(?:and\s+)?){1,12}$/i;
/** "No wait," before a second answer. */
const SECOND_THOUGHT = /^[\s,.;–—-]*(?:(?:oh|no|wait|actually|sorry|i meant?|rather|on second thoughts?|make (?:that|it)|scratch that)\b[\s,.;–—-]*)+/i;
/** A question that asks for work, after the answers: they still count. */
const ASKS_WORK = /^[\s,;]*(?:(?:and|also|then|but)\s+)*(?:can|could|will|would) you\b/i;

/** One about something else ("1 A, 2 B, and what's the status of the cart?"). */
const NEXT_QUESTION = /^\s*,?\s*(?:(?:and|also)\s+(?:also\s+)?(?:what|how|when|where|who|which|is|are|did|does|do|has|have)(?:'s|’s)?\b(?![^?]*\b(?:that|this|those|them|you think|difference|mean|happens?)\b)|(?:how long|when|where)\b)/i;

/** An option talked about, not picked ("2 B sounds risky"), and one taken back ("1 A, never mind"). */
const DESCRIBES = /^\s*(?:both\s+)?(is|are|isn'?t|aren'?t|sounds?|seems?|looks?|feels?|means|would|might|could|worries|scares)\b(?!\s+(?:both\s+)?(?:fine|good|great|ok|okay|perfect|best|right|better|the (?:one|way))\b)/i;
const DOUBTS = /^\s*(?:both\s+)?(?:won['’]?t|can['’]?t|cannot|doesn['’]?t|don['’]?t|isn['’]?t|needs?|has|hasn['’]?t|breaks|costs?|takes|not|never|if|unless|which|what|why|worries|scares|too\s+\w+|no way|please don['’]?t)\b/i;
const FINE = /^\s*(?:both\s+)?(?:is|are|sounds?|seems?|looks?|feels?)\s+(?:both\s+)?(?:fine|good|great|ok|okay|perfect|best|right|better|the (?:one|way))\b/i;
export const TAKES_BACK = /^\s*[,;–—-]?\s*(?:(?:actually|no|oh|hmm|wait|but|can you|could you|please)[\s,]+)*(?:let me (?!know\b)|i have (?:some )?doubts|i'?m worried|explain\b|tell me (?:the difference|more|why|what|how)\b|(?:first )?show me\b|(?:never ?mind|forget (?:it|that)|leave (?:it|that|them)|scratch that|cancel(?: that| it)?|no(?: way)?|nope|never|stop|wait|(?:please )?don['’]?t|hang on|hold off|hold on|not yet|on second thoughts?)(?=\s*(?:[.,!;]|$))|(?:i'?m )?not (?:so |too |really )?(?:sure|convinced)|i (?:don'?t|do not) (?:like|want|think)|i take (?:it|that) back)/i;

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth"];
/** "First one A, second one B" and "change 1 to B", as "1 A, 2 B" and "1 B". */
const said = (text: string) =>
  text
    .replace(/\b(?:the\s+)?(first|second|third|fourth|fifth|sixth)(?:\s+one)?,?\s+([a-z])(?=\s*(?:$|[.,;]|and\b|(?:the\s+)?(?:first|second|third|fourth|fifth|sixth)\b))/gi, (_, n: string, l: string) => `${ORDINALS.indexOf(n.toLowerCase()) + 1} ${l}`)
    // "2 should be A".
    .replace(/(^|[\s,.;])(\d|one|two|three|four|five|six)\s+should be\s+(?:option\s+)?(?=[a-z]\s*(?:$|[.,;!]))/gi, "$1$2 ")
    // Two, as it's often heard.
    .replace(/^(\s*(?:1|one)\s+[a-z]\b[\s,]*(?:and\s+)?)(?:to|too)\s+(?=[a-z]\s*(?:$|[.,;]))/i, (_, one: string) => `${one}2 `)
    .replace(/((?:^|[\s,.;]))(?:change|switch)\s+(?:my answer (?:on|to)\s+)?(?:number\s+)?(\d+|one|two|three|four|five|six)\s+to\s+(?=[a-z]\b)/gi, "$1$2 ")
    // "A for 1 and 2", "I'll take A on 1 and B on 2".
    .replace(/^\s*(?:option\s+)?([a-z])\s+(?:for|on)\s+(\d)\s+and\s+(\d)[\s.!]*$/i, "$2 $1, $3 $1")
    .replace(/^\s*(?:i'?ll|i'?d|let'?s)\s+(?:take|go with|pick|choose|say|do)\s+(?=[a-z]\s+(?:for|on)\s+\d)/i, "");

const NUMBER = `(\\d+|${SPOKEN.join("|")})(?![\\w'’])(?!\\s+(?:days?|weeks?|months?|hours?|minutes?|more|of|people|thing)\\b)`;
/** "1 A 2 yes": the next one, in words. */
const NEXT_YES = /^\s+(?:and\s+)?(?:\d|one|two|three|four|five|six)\s*[:,]?\s+(?:yes|yeah|yep|no|nope)\b/i;
const numberOf = (s: string) => Number(s) || SPOKEN.indexOf(s.toLowerCase()) + 1;

/** Whether what follows the answers asks about a decision they left out, and none of theirs. */
function asksOf(rest: string, out: Readonly<Record<number, string>>): boolean {
  if (/^\s*[,;]?\s*or\b/i.test(rest) || !(/^[^.!?\n]*\?/.test(rest) || /^\s*[,;]?\s*(?:(?:and|but|then|please|can you|could you)\s+)*(?:explain|tell me|show me|let me)\b/i.test(rest))) return false;
  const ns = [...rest.matchAll(new RegExp(`(?<![\\w'’])${NUMBER}`, "gi"))].map((m) => numberOf(m[1]));
  return ns.length > 0 && ns.every((n) => !out[n]);
}

/** "1 A, 2 B. Hold 2 for now": the ones put off again after they're given. */
const PUT_OFF = new RegExp(`(?<![\\w'’])(?:hold(?:\\s+off)?(?:\\s+on)?|leave|skip|scratch|forget|not|wait (?:on|with|for)|don['’]?t do)\\s+(?:number\\s+)?${NUMBER}(?:\\s*([a-z])(?![\\w'’]))?`, "gi");

/** The answers a message opens with and what it says after them. */
export function leadingAnswers(text: string): { picks: Record<number, string>; rest: string } {
  const got = read(text);
  if (!Object.keys(got.picks).length || !got.rest) return got;
  const off = [...got.rest.matchAll(PUT_OFF)].filter((m) => !m[2] || got.picks[numberOf(m[1])] === m[2].toUpperCase()).map((m) => numberOf(m[1]));
  const picks = Object.fromEntries(Object.entries(got.picks).filter(([n]) => !off.includes(Number(n))));
  return !off.length ? got : Object.keys(picks).length ? { picks, rest: got.rest } : { picks: {}, rest: text };
}

function read(text: string): { picks: Record<number, string>; rest: string } {
  // "1 A, 2 B", and the ways dictation writes it: "1a 2b", "1: A and 2: B", "one a, two b".
  // Read one pair at a time, so a long message can't make it backtrack.
  const pair = /\s*(?:[,;.&/+]\s*)?(?:(?:and|then|also|for)\s+)*(?:number\s+|#)?(\d+|one|two|three|four|five|six)[ \t]*(?:[:.),][ \t]*|is\s+)?(?:option\s+)?(decline|[a-z])(?![a-z]|\.[a-z])/iy;
  const swapped = LETTER_FIRST.test(text) ? text.replace(/(?:option\s+)?\b([a-z])\s+(?:for|on)\s+(\d+|one|two|three|four|five|six)\b/gi, "$2 $1") : plainly(said(text));
  if (swapped !== text) return read(swapped);
  const out: Record<number, string> = {};
  let at = OPENER.exec(text)?.[0].length ?? 0;
  let count = 0;
  // Those a full stop or a new line set apart from what comes after: doubts there aren't about them.
  let apart: { picks: Record<number, string>; at: number } | null = null;
  let last = 0;
  const next = (from: number) => ((pair.lastIndex = from), pair.exec(text));
  for (;;) {
    // "…, no, make that 2 B": what opens an answer can come between two.
    const gap = count ? at + /^(?:\s+(?:tonight|today|tomorrow|now|first|please)\b)?[\s,;.]*/.exec(text.slice(at))![0].length : at;
    const m = next(at) ?? (count ? next(gap + OPENER.exec(text.slice(gap))![0].length) : null);
    if (!m) break;
    // "For 2, I want to think".
    if (/^i$/i.test(m[2]) && /^[ \t]+[a-z]/i.test(text.slice(pair.lastIndex))) break;
    // "2 a bit later": a word, not the letter.
    const word = m[2] === "a" ? /^[ \t]+([a-z'’]+)/i.exec(text.slice(pair.lastIndex)) : null;
    if (word && !GOES_ON.test(word[0].trim()) && !SPOKEN.includes(word[1].toLowerCase()) && !OPENER.exec(`${word[1]} `)?.[0].trim() && !DESCRIBES.test(word[0]) && !/^(?:let'?s|also|both|or|explain|never|not|sounds|number|option)$/i.test(word[1])) break;
    if (count && /^\s*[.;]|^[ \t]*\n/.test(text.slice(at, pair.lastIndex))) apart = { picks: { ...out }, at };
    last = Number(m[1]) || SPOKEN.indexOf(m[1].toLowerCase()) + 1;
    out[last] = m[2].length > 1 ? DECLINE : m[2].toUpperCase();
    at = pair.lastIndex;
    count++;
  }
  // Two answers or more can run into whatever else you said; one alone needs
  // punctuation or the end after it, so "3D printing" isn't an answer.
  const rest = text.slice(at);
  // "1 A, no wait, 1 B": the second is the answer.
  const fix = count ? SECOND_THOUGHT.exec(rest) : null;
  const then = fix ? read(rest.slice(fix[0].length)) : null;
  if (then && Object.keys(then.picks).length) return { picks: { ...out, ...then.picks }, rest: then.rest };
  // "1 A, actually B": the letter alone is for the last one.
  const letter = fix ? /^(?:option\s+)?([a-z])(?![\w'’])/i.exec(rest.slice(fix[0].length)) : null;
  const after = letter ? rest.slice(fix![0].length + letter[0].length) : "";
  if (letter && /^\s*(?:$|[.,;!\n]|please\b|thanks\b|instead\b|for\b)/i.test(after)) return { picks: { ...out, [last]: letter[1].toUpperCase() }, rest: after.replace(/^\s*[.;,!]?\s*/, "") };
  const only = apart as { picks: Record<number, string>; at: number } | null;
  const others = only ? { picks: only.picks, rest: text.slice(only.at).replace(/^\s*[.;,]?\s*/, "") } : { picks: {}, rest: text };
  // Only words that can follow an answer leave it one: "2 B won't work" is about 2.
  // After two or more it's an order as often: only doubts are about the last.
  const goesOn = (count > 1 && !DOUBTS.test(rest)) || NEXT_YES.test(rest) || /^\s*(?:$|[.,;!)\n])/.test(rest) || GOES_ON.test(rest.trimStart()) || FINE.test(rest) || SECOND_THOUGHT.test(rest) || ASKS_WORK.test(rest) || NEXT_QUESTION.test(rest) || TAKES_BACK.test(rest) || /^\s*or\b/i.test(rest);
  const about = count ? (DESCRIBES.exec(rest) ?? (goesOn ? null : [rest, ""])) : null;
  if (about) {
    // "1 A, 2 B sounds risky" is about 2; "…are both risky" about them all.
    const { [last]: _, ...left } = out;
    // What was picked on it before still is.
    const kept = only?.picks[last] ? { ...left, [last]: only.picks[last] } : left;
    return /^are/i.test(about[1]) || !Object.keys(kept).length ? others : { picks: kept, rest: `${last} ${out[last]}${rest}` };
  }
  // "1 A, what does 2 mean?" is about 2, which it leaves open.
  if (count && asksOf(rest, out)) return { picks: out, rest: rest.replace(/^\s*[.;,!]?\s*/, "") };
  if (count && THEN_NOT.test(rest)) return { picks: {}, rest: text };
  if (count && TAKES_BACK.test(rest)) return others;
  // "1 A, is that safe?" asks; "1 A, or 1 B" hasn't chosen.
  if (count && (/^\s*[,;]?\s*or\b/i.test(rest) || (/^[^.!?\n]*\?/.test(rest) && !ASKS_WORK.test(rest) && !NEXT_QUESTION.test(rest)))) return others;
  return count && (/^\s*($|[.;,!\n])/.test(rest) || ((count >= 2 || NEXT_YES.test(rest)) && /^\s/.test(rest)))
    ? { picks: out, rest: rest.replace(/^\s*[.;,!]?\s*/, "") }
    : { picks: {}, rest: text };
}

/** The answers a message opens with, as tapping writes them ("1 A, 2 B"),
 *  so a reply can show what you picked. Nothing for anything else, like
 *  "3D printing". */
export function answersIn(text: string): Record<number, string> {
  return leadingAnswers(text).picks;
}
