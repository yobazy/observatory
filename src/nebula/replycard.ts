// A reply read as a card, for the reader view: a bold first line as its
// headline, a line of status dots as chips, a "Needs you" (or "Decisions")
// list whose lettered options become buttons, "Details" folded away, and
// the closing "Safe to close" line set apart at the foot. Anything the
// reply doesn't say that way stays as prose, so a reply written any other
// way reads as it always did. Kept free of the app so its tests run under
// plain Node.

export { ENDS_MARKED, MARKED, suggested } from "./replyPicks.ts";
import { saysRunning } from "./checkin.ts";
import { answerInWords, limited, plainly, type Words } from "./replyWords.ts";
import { textCache } from "./textCache.ts";
import { OPTION, boldWhole, detailUnder, readOptionLine, sentenceEnd, splitDots, splitOption, type Option } from "./askOptions.ts";
import { imagesIn } from "./replyImages.ts";

export type { Option } from "./askOptions.ts";
export { readVerdict } from "./verdictLine.ts";

export type Tone = "done" | "wait" | "bad" | "idle";

export interface Chip {
  tone: Tone;
  text: string;
}

/** One numbered decision: "2. Ship today?  A today · B Monday". */
export interface Ask {
  n: number;
  text: string;
  options: Option[];
  /** What an earlier reply said about the same question that this one
   *  leaves out: a decision asked again tends to lose its why. */
  before?: string;
  /** A later reply asks it again, so this one is only history. */
  superseded?: boolean;
  /** An earlier reply asked it too; this is its newest version. */
  revised?: boolean;
}

export interface Card {
  /** Inline Markdown, without the bold around it. */
  headline: string | null;
  chips: Chip[];
  /** Markdown: everything not read as one of the other parts. */
  body: string;
  asks: Ask[];
  /** Markdown under the Needs you list: "I'd pick 1A, 2B…". */
  asksNote: string;
  details: string | null;
  /** The images the reply names, in order, as it writes them (replyImages.ts). */
  images: string[];
  /** Absolute paths of the videos it names: in backticks a path may have
   *  spaces, as a render's file name often does. */
  videos: string[];
  /** The closing line: "✅ Safe to close", "🟠 Keep open: …". */
  verdict: Chip | null;
}

const TONES: [RegExp, Tone][] = [
  [/^(✅|🟢|☑️|✔️)/u, "done"],
  [/^(🟠|🟡|⏳)/u, "wait"],
  [/^(🔴|❌)/u, "bad"],
  [/^(⚪|⚫|◽)/u, "idle"],
];

const toneOf = (s: string): Tone | null => TONES.find(([re]) => re.test(s))?.[1] ?? null;

/** "✅ done · 🟠 waiting on you" as chips, or null when any part has no dot. */
export function readChips(line: string): Chip[] | null {
  const parts = line.split(/\s+·\s+/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const chips: Chip[] = [];
  for (const p of parts) {
    const tone = toneOf(p);
    if (!tone) return null;
    chips.push({ tone, text: p.replace(TONES.find(([, t]) => t === tone)![0], "").replace(/^️/, "").trim() });
  }
  return chips;
}

/** "Ship today?  A today · B Monday" into the question and its options,
 *  lettered from A in order. No options when it doesn't read that way. */
export function readAsk(n: number, line: string): Ask {
  let lastWritten = "";
  const optionsFrom = (at: number): Option[] | null => {
    const parts = splitDots(
      line
        .slice(at)
        // "A · today" separates the letter with a dot too; make it "A: today"
        // so splitting on the dots between options leaves it whole.
        .replace(/(^|\s)((?:\*\*|__)?[A-Z](?:\*\*|__)?)\s+·\s+/g, "$1$2: "),
    );
    lastWritten = parts[parts.length - 1] ?? "";
    const options = parts.map((p, i) => {
      const got = OPTION.exec(p.trim());
      if (!got || got[1] !== String.fromCharCode(65 + i)) return null;
      const aside = got[2]?.trim();
      const whole = boldWhole(p, got[1], got[3].trim());
      if (whole) return aside ? { ...whole, label: `${aside} ${whole.label}` } : whole;
      return { letter: got[1], label: aside ? `${aside} ${got[3].trim()}` : got[3].trim() };
    });
    return options.length >= 2 && options.every(Boolean) ? (options as Option[]) : null;
  };
  // Every "A" that could start the options; the convention puts two spaces
  // before them, so those win over an "A" inside the question.
  const starts = [...line.matchAll(/(\s+)(?=(?:\*\*|__)?A(?:\s*\([^)]*\))?(?:\s*[:.)·–—-])?(?:\*\*|__)?(?:\s*[:.)·–—-])?\s)/g)].map((m) => ({
    at: m.index! + m[1].length,
    wide: m[1].length > 1,
  }));
  const valid = starts.filter((s) => optionsFrom(s.at));
  const pick = valid.find((s) => s.wide) ?? valid[valid.length - 1];
  if (!pick) return lettersOnly(n, line) ?? { n, text: line.trim(), options: [] };
  const options = optionsFrom(pick.at)!;
  let text = line.slice(0, pick.at).trim();
  // Sentences after the last option are about the choice, not part of it;
  // they stay with the question.
  const last = options[options.length - 1];
  const end = options.length > 1 ? sentenceEnd(last.label) : -1;
  if (end > 0) {
    text += ` ${last.label.slice(end).trim()}`;
    last.label = last.label.slice(0, end - 1).trim();
    // "**B Monday**. Depends on 1." closes its bold before the sentence.
    const whole = !last.bold && boldWhole(lastWritten, last.letter, last.label);
    if (whole) Object.assign(last, whole);
  }
  return { n, text, options };
}

/** "The line?  A · B · C · or your own words": letters alone, when the
 *  options were spelled out above. Their labels come from those lines; what
 *  follows the last letter stays with the question. */
function lettersOnly(n: number, line: string): Ask | null {
  const [first, ...rest] = line.trim().split(/\s+·\s+/);
  const lead = /\sA$/.test(first) ? first.slice(0, -1).trimEnd() : "";
  const letters = ["A"];
  while (rest.length && rest[0] === String.fromCharCode(65 + letters.length)) letters.push(rest.shift()!);
  if (!lead || letters.length < 2) return null;
  const more = rest.join(" · ");
  const tail = more ? ` ${more[0].toUpperCase()}${more.slice(1)}` : "";
  return { n, text: `${lead}${tail}`, options: letters.map((letter) => ({ letter, label: "" })) };
}

/** A lettered line elsewhere in the reply, "- A "From sneakers…" Specific…",
 *  as the label for a letter-only option: its quote, or its first sentence. */
function labelFrom(text: string, letter: string): string {
  const m = new RegExp(`^\\s*[-*]\\s+(?:\\*\\*|__)?${letter}(?:\\*\\*|__)?[:.)]?\\s+(\\S.*)$`, "m").exec(text);
  if (!m) return "";
  const quote = /^(["“][^"”]+["”])/.exec(m[1]);
  return quote ? quote[1] : m[1].replace(/([.!?])\s.*$/, "$1");
}

const SECTION = /^\s*(?:#{1,4}\s*)?(?:\*\*|__)?\s*(Needs you|Decisions?|Details)(?:\s*\([^)]*\))?[\s:.*_]*$/i;
// "**Needs you:** nothing tonight." starts the section and says it too, as
// does "**Needs you.** My pick is in bold."
const SECTION_INLINE = /^\s*(?:\*\*|__)(Needs you|Decisions?|Details)(?:\s*\([^)]*\))?[:.]?(?:\*\*|__)[:.]?\s+(\S.*)$/i;
// The close verdict a reply ends on, once its bold is gone, also as a bullet.
const VERDICT = /^\s*(?:[-*]\s+)?(✅|🟠|🔴)\uFE0F?\s*((?:Safe to close|Keep open|Don['’]t close|Do not close)\b.*)$/u;

/** A line like "**🟠 Keep open:** waiting on 2", read as a close verdict. */
function verdictOf(line: string): Chip | null {
  const m = VERDICT.exec(line.replace(/\*\*|__/g, ""));
  return m ? { tone: toneOf(m[1])!, text: m[2].trim() } : null;
}

// A numbered decision, also as a bullet or with its number in bold:
// "2. Ship today?", "- 2. Ship today?", "- **2. Ship today?** A …".
const ITEM = /^\s*(?:[-*]\s+)?(\*\*|__)?(\d+)[.)]\s+(.+)$/;
const VIDEO = /`(\/[^`\n]+\.(?:mp4|m4v|mov|webm))`|(?:^|[\s("'[])(\/[^\s`)"'\]]+\.(?:mp4|m4v|mov|webm))/gi;

// Where a Needs you or Decisions heading started, among the section's lines.
const SECTION_START = "\u0000";

/** Paragraphs, with fenced code kept whole. */
function paragraphs(text: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (!fenced && !line.trim()) {
      if (cur.length) out.push(cur.join("\n"));
      cur = [];
    } else cur.push(line);
  }
  if (cur.length) out.push(cur.join("\n"));
  return out;
}

/** Decisions run together on one line ("2. Ship? A x · B y 3. Name? A …")
 *  split back into one per number, where the numbers count up. */
function splitAsks(line: string): string[] {
  const first = ITEM.exec(line);
  if (!first) return [line];
  const out: string[] = [];
  let next = Number(first[2]) + 1;
  let rest = line;
  for (;;) {
    const at = rest.search(new RegExp(`\\s(?:\\*\\*|__)?${next}[.)]\\s+\\S`));
    // The one before has to have read as a choice, so "under 5. Then" stays.
    if (at < 0 || !readAsk(0, rest.slice(0, at).replace(ITEM, "$3")).options.length) break;
    out.push(rest.slice(0, at));
    rest = rest.slice(at + 1);
    next++;
  }
  return [...out, rest];
}

/** `text` read as a card, once per text (textCache): the Read view asks on
 *  every render and poll. What it returns is shared, so leave it as it is. */
export const readCard = textCache(parseCard);

function parseCard(text: string): Card {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  // The verdict on the last line comes off before anything else reads it,
  // unless it's all the reply says.
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const verdict = lines.length > 1 ? verdictOf(lines[lines.length - 1]) : null;
  if (verdict) lines.pop();
  // Split into the part before any section, and the sections by name.
  const lead: string[] = [];
  const sections: Record<"needs" | "details", string[]> = { needs: [], details: [] };
  let into: string[] = lead;
  let fenced = false;
  for (const [i, line] of lines.entries()) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    // A bare "Details" line only starts a section after a blank line; bold
    // or a heading always does.
    const marked = /^\s*(#|\*\*|__)/.test(line);
    const s =
      fenced || (!marked && i > 0 && lines[i - 1].trim()) ? null : (SECTION.exec(line) ?? SECTION_INLINE.exec(line));
    if (s) {
      into = s[1].toLowerCase() === "details" ? sections.details : sections.needs;
      if (into === sections.needs) into.push(SECTION_START);
      if (s[2]) into.push(s[2]);
    } else into.push(line);
  }

  const paras = paragraphs(lead.join("\n"));
  let headline: string | null = null;
  let chips: Chip[] = [];
  const bold = paras.length ? /^\s*(?:\*\*|__)([^\n]+?)(?:\*\*|__)\s*$/.exec(paras[0]) : null;
  if (bold && !/\*\*|__/.test(bold[1])) {
    headline = bold[1].trim();
    paras.shift();
  }
  if (paras.length && !paras[0].includes("\n")) {
    const got = readChips(paras[0]);
    if (got) {
      chips = got;
      paras.shift();
    }
  }

  const asks: Ask[] = [];
  const note: string[] = [];
  // The decision lines under it still belong to; prose after it closes it.
  let open: Ask | null = null;
  // The lines each ask's own-line options came from, to give back if they
  // don't make a choice.
  const lined = new Map<Ask, string[]>();
  // The last option written on a line of its own, for the lines indented
  // under it that say what picking it does.
  let optLine = "";
  // A command fenced under a question keeps its lines, so it shows as a
  // block to run or copy rather than run into the question's text.
  let fence: string | null = null;
  // A numbered list a "Before you sign:" line or a bold heading leads into
  // is that list, not decisions; it stays where it was written, unless an
  // item in it turns out to offer a choice or asks a question.
  const listed = new Map<Ask, { at: number; lines: string[] }>();
  let leadIn = false;
  for (const line of sections.needs.flatMap(splitAsks)) {
    if (line === SECTION_START) {
      open = null;
      leadIn = false;
      continue;
    }
    const fenceLine = /^(\s*)(```|~~~)/.exec(line);
    if (open && (fence !== null || fenceLine)) {
      const indent = fence ?? fenceLine![1];
      open.text += `\n${line.startsWith(indent) ? line.slice(indent.length) : line.trimStart()}`;
      listed.get(open)?.lines.push(line);
      if (fenceLine) fence = fence === null ? fenceLine[1] : null;
      continue;
    }
    const item = ITEM.exec(line);
    const opt = open && readOptionLine(line);
    if (item) {
      // Bold that opened before the number closes after the question; drop it.
      const text = item[1] ? item[3].replace(item[1], "") : item[3];
      asks.push((open = readAsk(Number(item[2]), text)));
      optLine = "";
      if (leadIn) listed.set(open, { at: note.length, lines: [line] });
    } else if (open && opt && opt.letter === String.fromCharCode(65 + open.options.length)) {
      open.options.push(opt);
      lined.set(open, [...(lined.get(open) ?? []), line]);
      listed.get(open)?.lines.push(line);
      optLine = line;
    } else if (open && optLine && detailUnder(open.options[open.options.length - 1], optLine, line)) {
      lined.get(open)!.push(line);
      listed.get(open)?.lines.push(line);
    } else if (open && /^\s{2,}\S/.test(line)) {
      // The options can sit together on the indented line under the
      // question: "   A x (recommended) · B y · C z".
      const joined = open.options.length ? null : readAsk(open.n, `${open.text}  ${line.trim()}`);
      if (joined?.options.length) Object.assign(open, joined);
      else open.text += ` ${line.trim()}`;
      listed.get(open)?.lines.push(line);
    } else {
      if (line.trim()) {
        open = null;
        const plain = line.replace(/\*\*|__/g, "").trim();
        leadIn = plain.endsWith(":") || /^\s*(#|\*\*|__)/.test(line);
      }
      note.push(line);
    }
  }

  // A lone option on its own line isn't a choice; give it back as written.
  for (const a of asks) {
    if (a.options.length === 1 && lined.has(a)) {
      a.text += `\n${lined.get(a)!.join("\n")}`;
      a.options = [];
    }
    for (const o of a.options) {
      if (!o.label) o.label = labelFrom(paras.join("\n"), o.letter);
      splitOption(o);
    }
  }
  // The lead-in's list goes back under it, last first so the places hold.
  for (const a of [...asks].reverse()) {
    const at = listed.get(a);
    if (!at || a.options.length || a.text.includes("?")) continue;
    note.splice(at.at, 0, ...at.lines);
    asks.splice(asks.indexOf(a), 1);
  }

  const details = sections.details.join("\n").trim();
  const images = imagesIn(text);
  const videos = [...new Set([...text.matchAll(VIDEO)].map((m) => m[1] ?? m[2]))];
  return {
    headline,
    chips,
    body: paras.join("\n\n").trim(),
    asks,
    asksNote: note.join("\n").trim(),
    details: details || null,
    images,
    videos,
    verdict,
  };
}

/** Whether there's more to it than prose. */
export const isCard = (c: Card) => !!(c.headline || c.chips.length || c.asks.length || c.details || c.verdict);

/** What tapping answers sends: "1 A, 2 B", then anything typed after it. */
export function answerText(picks: Record<number, string>, typed: string): string {
  const all = Object.entries(picks)
    .filter(([, l]) => l.trim())
    .sort(([a], [b]) => Number(a) - Number(b));
  // A lettered answer is "2 B"; one written in ("Other…") gets a line of its own.
  const letters = all.filter(([, l]) => /^[A-Z]$/.test(l));
  const written = all.filter(([, l]) => !/^[A-Z]$/.test(l)).map(([n, l]) => `${n}: ${l.trim()}`);
  const said = [letters.map(([n, l]) => `${n} ${l}`).join(", "), ...written].filter(Boolean).join("\n");
  const rest = typed.trim();
  if (!said || !rest) return said || rest;
  // Answers to earlier replies, from the tray, keep a paragraph of their own.
  return written.length || rest.startsWith("About your reply") ? `${said}\n\n${rest}` : `${said}. ${rest}`;
}

/** A reply's opening words, to say which one you mean: its first line with
 *  the Markdown taken off, cut short. */
export function replyQuote(text: string, max = 80): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  const plain = line
    .replace(/^\s*(#{1,6}\s+|[-*]\s+|\d+[.)]\s+|>\s*)/, "")
    .replace(/(\*\*|__|`)/g, "")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}

/** What "Point at this" sends: which reply, how it looked, then what you
 *  said about it. */
export function pointerText(quote: string, shot: string | null, said: string): string {
  const about = `About your reply that starts "${quote}"`;
  const look = shot ? ` (how the Read view showed it: ${shot})` : "";
  const rest = said.trim();
  return rest ? `${about}${look}\n\n${rest}` : `${about}${look}`;
}

/** The same, a sentence of its own. */
const THEN_NOT = /^\s*[.!]\s*(?:(?:actually|no|oh|hmm|wait)[\s,]+)*(?:never ?mind|forget (?:it|that)|scratch that|cancel(?: that| it)?|no(?: way| wait)?|nope|never|stop|wait|hold (?:on|off)|hang on|not yet|let me (?!know\b)[^.!?\n]*|on second thoughts?|i have (?:some )?doubts)[\s.!]*$/i;

/** The answers a message opens with, as tapping writes them ("1 A, 2 B"),
 *  so a reply can show what you picked. Nothing for anything else, like
 *  "3D printing". */
export function answersIn(text: string): Record<number, string> {
  return leadingAnswers(text).picks;
}

/** Every answer a message gives: the lettered ones it opens with, and any
 *  written in on a line of their own ("2: keep it for a week"). */
export function answersSaid(text: string): Record<number, string> {
  const out = { ...answersIn(text) };
  for (const m of text.matchAll(/^(\d+): (\S.*)$/gm)) out[Number(m[1])] ??= m[2].trim();
  return out;
}

const SPOKEN = ["one", "two", "three", "four", "five", "six"];

/** "Ok, 1 A", "let's go with 1 A", "actually, 1 B": said before the answers, and no part of them. */
const OPENER = /^\s*(?:(?:(?:please|ok|okay|yes|yeah|yep|no|sure|alright|so|um|uh|actually|sorry|wait|great|good|perfect|cool|thanks|thank you|i think|definitely|my answers?(?: is| are)?|(?:i'?d|i would|i'?ll|let'?s) say|change|i want|make(?: that| it)?|(?:let'?s |i'?d |i would |i'?ll |i )?(?:go with|go for|do|pick|take|choose))\b[,.!]?\s+)){0,5}/i;

/** What goes on after one answer, and doesn't question it: "1 A but only the EU". */
const GOES_ON = /^(?:$|[.!]\s*|[,;]\s+(?!or\b)|(?:[-–—]|but|and|with|only|just|for|then|please|because|since|if|when|unless|except|instead|thanks|sounds good|looks good|is fine|works|by|before|after|until|today|tonight|tomorrow|first|again|now|too(?=\s*(?:$|[.,;!]))|as well|go ahead|go for it|do it|both|on both|right away|asap|immediately|soon|next|using|via|also|plus|so|to|in|on|at|from|once|while|like|i think|i guess|as|my friend|man|mate|let'?s go|go|all good|nice|obviously|right|cool|great|perfect|done|that'?s (?:it|all))(?![\w'’]))/i;

/** One answer said on its own way, when the card offers it: with words
 *  after it ("1 A but only the EU"), or, on a card that asks one thing, by
 *  its letter ("A", "go with b"), or one letter "for both". A question, or a
 *  second letter ("1 A or B"), isn't an answer: left open, it can still be
 *  given; closed by mistake, it's gone from every list. */
function loneAnswer(asks: readonly Ask[], given: string, words: Words): { picks: Record<number, string>; rest: string } | null {
  const text = plainly(given);
  const said = text
    .slice(OPENER.exec(text)?.[0].length ?? 0)
    .trim()
    .replace(/^(?:both|all(?: of them)?)\s+([a-z])(?![\w'’])/i, "$1 for both");
  if (said.includes("?")) return null;
  const choices = asks.filter((a) => a.options.length);
  const inWords = answerInWords(choices, text, words);
  const most = inWords ? { picks: inWords, rest: "" } : limited(choices, text, words);
  if (most) return most;
  const numbered = new RegExp(`^(?:number\\s+|#)?(\\d+|${SPOKEN.join("|")})[ \\t]*(?:[:.)][ \\t]*|is\\s+)?(?:option\\s+)?([A-Za-z])(?![\\w'’/-]|\\.[A-Za-z])\\s*`, "i").exec(said);
  const bare = numbered ? null : /^(?:option\s+)?([A-Za-z])(?![\w'’/-])\s*/i.exec(said);
  const m = numbered ?? bare;
  if (!m) return null;
  const rest = said.slice(m[0].length);
  const letter = m[numbered ? 2 : 1].toUpperCase();
  const all = bare && choices.length > 1 && /^for (?:both|all|everything|all of them|both of them)\b[.!]?\s*/i.exec(rest);
  if (/^[,\s]*(?:and|then|or)\s+(?:then\s+)?(?:option\s+)?[a-z](?![\w'’])\s*[.!]?$/i.test(rest)) return null;
  if (!GOES_ON.test(rest) || THEN_NOT.test(rest) || TAKES_BACK.test(rest) || /(?<![\w'’])(?:[B-HJ-Z]|\d+\s*[A-Za-z])(?![\w'’])/.test(rest)) return null;
  const ns = all ? choices.map((a) => a.n) : numbered ? [Number(m[1]) || SPOKEN.indexOf(m[1].toLowerCase()) + 1] : choices.length === 1 ? [choices[0].n] : [];
  if (!ns.length || !ns.every((n) => choices.some((a) => a.n === n && a.options.some((o) => o.letter === letter)))) return null;
  return { picks: Object.fromEntries(ns.map((n) => [n, letter])), rest: rest.slice(all ? all[0].length : 0).replace(/^[.,;!]\s*/, "").trim() };
}

/** "1 A and 2 yes": the rest answers in words, by number. */
function withMore(asks: readonly Ask[], got: { picks: Record<number, string>; rest: string }) {
  const more = got.rest.trim() ? answerInWords(asks.filter((a) => a.options.length && !got.picks[a.n]), got.rest.replace(/^\s*(?:and|then)\s+/i, ""), "own") : null;
  return more ? { picks: { ...got.picks, ...more }, rest: "" } : got;
}

/** Every answer a message gives to a card's decisions; `words`: a "yes" may
 *  be one, as nothing else has been said since it asked. */
export function answersTo(asks: readonly Ask[], text: string, words: Words = false): Record<number, string> {
  const said = answersSaid(text);
  const got = Object.keys(said).length ? { picks: said, rest: leadingAnswers(text).rest } : loneAnswer(asks, text, words);
  return got ? withMore(asks, got).picks : {};
}

/** "A for 1, B for 2", and nothing else. */
const LETTER_FIRST = /^\s*(?:please\s+)?(?:(?:option\s+)?[a-z]\s+(?:for|on)\s+(?:\d+|one|two|three|four|five|six)\b[\s,.;&]*(?:and\s+)?){1,12}$/i;
/** "No wait," before a second answer. */
const SECOND_THOUGHT = /^[\s,.;–—-]*(?:(?:oh|no|wait|actually|sorry|i meant?|rather|make (?:that|it)|scratch that)\b[\s,.;–—-]*)+/i;
/** A question that asks for work, after the answers: they still count. */
const ASKS_WORK = /^[\s,;]*(?:(?:and|also|then|but)\s+)*(?:can|could|will|would) you\b/i;

/** One about something else ("1 A, 2 B, and what's the status of the cart?"). */
const NEXT_QUESTION = /^\s*,?\s*(?:(?:and|also)\s+(?:also\s+)?(?:what|how|when|where|who|which|is|are|did|does|do|has|have)(?:'s|’s)?\b(?![^?]*\b(?:that|this|those|them|you think|difference|mean|happens?)\b)|(?:how long|when|where)\b)/i;

/** An option talked about, not picked ("2 B sounds risky"), and one taken back ("1 A, never mind"). */
const DESCRIBES = /^\s*(?:both\s+)?(is|are|isn'?t|aren'?t|sounds?|seems?|looks?|feels?|means|would|might|could|worries|scares)\b(?!\s+(?:both\s+)?(?:fine|good|great|ok|okay|perfect|best|right|better|the (?:one|way))\b)/i;
const FINE = /^\s*(?:both\s+)?(?:is|are|sounds?|seems?|looks?|feels?)\s+(?:both\s+)?(?:fine|good|great|ok|okay|perfect|best|right|better|the (?:one|way))\b/i;
const TAKES_BACK = /^\s*[,;–—-]?\s*(?:(?:actually|no|oh|hmm|wait|but|can you|could you|please)[\s,]+)*(?:let me (?!know\b)|i have (?:some )?doubts|i'?m worried|explain\b|tell me (?:the difference|more|why|what|how)\b|(?:first )?show me\b|(?:never ?mind|forget (?:it|that)|leave (?:it|that|them)|scratch that|cancel(?: that| it)?|no(?: way)?|nope|never|stop|wait|(?:please )?don['’]?t|hang on|hold off|hold on|not yet|on second thoughts?)(?=\s*(?:[.,!;]|$))|(?:i'?m )?not (?:so |too |really )?(?:sure|convinced)|i (?:don'?t|do not) (?:like|want|think)|i take (?:it|that) back)/i;

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth"];
/** "First one A, second one B" and "change 1 to B", as "1 A, 2 B" and "1 B". */
const said = (text: string) =>
  text
    .replace(/\b(?:the\s+)?(first|second|third|fourth|fifth|sixth)(?:\s+one)?,?\s+([a-z])(?=\s*(?:$|[.,;]|and\b|(?:the\s+)?(?:first|second|third|fourth|fifth|sixth)\b))/gi, (_, n: string, l: string) => `${ORDINALS.indexOf(n.toLowerCase()) + 1} ${l}`)
    // Two, as it's often heard.
    .replace(/^(\s*(?:1|one)\s+[a-z]\b[\s,]*(?:and\s+)?)(?:to|too)\s+(?=[a-z]\s*(?:$|[.,;]))/i, (_, one: string) => `${one}2 `)
    .replace(/^(\s*(?:(?:please|ok|okay|actually)[\s,]+)*change\s+(?:number\s+)?(?:\d+|one|two|three|four|five|six))\s+to\s+(?=[a-z]\b)/i, "$1 ");

/** The answers a message opens with and what it says after them. */
function leadingAnswers(text: string): { picks: Record<number, string>; rest: string } {
  // "1 A, 2 B", and the ways dictation writes it: "1a 2b", "1: A and 2: B", "one a, two b".
  // Read one pair at a time, so a long message can't make it backtrack.
  const pair = /\s*(?:[,;.&/+]\s*)?(?:(?:and|then|also|for)\s+)*(?:number\s+|#)?(\d+|one|two|three|four|five|six)[ \t]*(?:[:.),][ \t]*|is\s+)?(?:option\s+)?(decline|[a-z])(?![a-z]|\.[a-z])/iy;
  const swapped = LETTER_FIRST.test(text) ? text.replace(/(?:option\s+)?\b([a-z])\s+(?:for|on)\s+(\d+|one|two|three|four|five|six)\b/gi, "$2 $1") : plainly(said(text));
  if (swapped !== text) return leadingAnswers(swapped);
  const out: Record<number, string> = {};
  let at = OPENER.exec(text)?.[0].length ?? 0;
  let count = 0;
  // Those a full stop or a new line set apart from what comes after: doubts there aren't about them.
  let apart: { picks: Record<number, string>; at: number } | null = null;
  let last = 0;
  const next = (from: number) => ((pair.lastIndex = from), pair.exec(text));
  for (;;) {
    // "…, no, make that 2 B": what opens an answer can come between two.
    const gap = count ? at + /^[\s,;.]*/.exec(text.slice(at))![0].length : at;
    const m = next(at) ?? (count ? next(gap + OPENER.exec(text.slice(gap))![0].length) : null);
    if (!m) break;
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
  const then = fix ? leadingAnswers(rest.slice(fix[0].length)) : null;
  if (then && Object.keys(then.picks).length) return { picks: { ...out, ...then.picks }, rest: then.rest };
  // "1 A, actually B": the letter alone is for the last one.
  const letter = fix ? /^(?:option\s+)?([a-z])(?![\w'’])/i.exec(rest.slice(fix[0].length)) : null;
  const after = letter ? rest.slice(fix![0].length + letter[0].length) : "";
  if (letter && /^\s*(?:$|[.,;!\n]|please\b|thanks\b|instead\b|for\b)/i.test(after)) return { picks: { ...out, [last]: letter[1].toUpperCase() }, rest: after.replace(/^\s*[.;,!]?\s*/, "") };
  const only = apart as { picks: Record<number, string>; at: number } | null;
  const others = only ? { picks: only.picks, rest: text.slice(only.at).replace(/^\s*[.;,]?\s*/, "") } : { picks: {}, rest: text };
  // Only words that can follow an answer leave it one: "2 B won't work" is about 2.
  const goesOn = /^\s*(?:$|[.,;!)\n])/.test(rest) || GOES_ON.test(rest.trimStart()) || FINE.test(rest) || SECOND_THOUGHT.test(rest) || ASKS_WORK.test(rest) || NEXT_QUESTION.test(rest) || TAKES_BACK.test(rest) || /^\s*or\b/i.test(rest);
  const about = count ? (DESCRIBES.exec(rest) ?? (goesOn ? null : [rest, ""])) : null;
  if (about) {
    // "1 A, 2 B sounds risky" is about 2; "…are both risky" about them all.
    const { [last]: _, ...left } = out;
    // What was picked on it before still is.
    const kept = only?.picks[last] ? { ...left, [last]: only.picks[last] } : left;
    return /^are/i.test(about[1]) || !Object.keys(kept).length ? others : { picks: kept, rest: `${last} ${out[last]}${rest}` };
  }
  if (count && THEN_NOT.test(rest)) return { picks: {}, rest: text };
  if (count && TAKES_BACK.test(rest)) return others;
  // "1 A, is that safe?" asks; "1 A, or 1 B" hasn't chosen.
  if (count && (/^\s*[,;]?\s*or\b/i.test(rest) || (/^[^.!?\n]*\?/.test(rest) && !ASKS_WORK.test(rest) && !NEXT_QUESTION.test(rest)))) return others;
  return count && (/^\s*($|[.;,!\n])/.test(rest) || (count >= 2 && /^\s/.test(rest)))
    ? { picks: out, rest: rest.replace(/^\s*[.;,!]?\s*/, "") }
    : { picks: {}, rest: text };
}

/** Whether a decision takes `l`: one of its letters, or none of them. */
export const offersPick = (a: Ask, l: string) => a.options.some((o) => o.letter === l) || (l === DECLINE && a.options.length > 0);

/** The answers you're typing or dictating into the box ("2 a, 3 b"), as
 *  taps on the card they answer, with the rest of what you said. Only
 *  answers the card offers count; anything else leaves the text alone.
 *  `words`: "yes" answers its one Yes or No. */
export function typedAnswers(card: Pick<Card, "asks"> | null, text: string, words: Words = true): { picks: Record<number, string>; rest: string } {
  let got: { picks: Record<number, string>; rest: string } = card?.asks.length ? leadingAnswers(text) : { picks: {}, rest: text };
  if (card && !Object.keys(got.picks).length) got = loneAnswer(card.asks, text, words) ?? got;
  const known = Object.entries(got.picks).every(([n, l]) => card!.asks.some((a) => a.n === Number(n) && offersPick(a, l)));
  return Object.keys(got.picks).length && known ? withMore(card!.asks, got) : { picks: {}, rest: text };
}

/** What Decline answers a decision with, as a written-in answer: "2: decline". */
export const DECLINE = "decline";

/** What "Catch me up" sends: a fresh card restating every decision still
 *  open in the thread, so the earlier ones it replaces can be put away. */
export const CATCH_UP =
  "Catch me up: where does this thread stand now? Reply as a card: what's done, what's still running or waiting, and under Needs you every decision from this thread that's still open, numbered from 1 with lettered options. Leave out the ones I've answered or that no longer matter. Give each decision's why after a dash, as I've asked for every Needs you item.";

/** What set a turn off: the last thing you said before entry `n` that
 *  wasn't only answers to decisions. */
export function askedBefore(entries: { n: number; kind: string; text: string }[], n: number): string {
  return [...entries].reverse().find((e) => e.kind === "you" && e.n < n && !onlyAnswers(e.text))?.text ?? "";
}

/** The card itself asks you something: numbered decisions, or a Needs
 *  you note on a card that isn't finished ("Needs you: Nothing." isn't, nor
 *  "Nothing until it finishes" while its verdict says the work is running). */
export const asksYou = (card: Card) =>
  card.asks.length > 0 ||
  (!emptyNote(card.asksNote) && card.verdict?.tone !== "done" && !(saysRunning(card.verdict) && onlyWait(card.asksNote)));

/** A Needs you that opens on there being nothing to do yet ("Nothing until
 *  it finishes. I'm watching the run…"), with no "but" or "unless" after it
 *  in that sentence. Only read so while the work it waits on is running:
 *  "Nothing until you've tried it" asks you something. */
const onlyWait = (note: string) => /^[-*•\s]*(nothing|none)\b(?![^.\n]*\b(but|unless|except|other than|apart from)\b)/i.test(note.trim());

/** A Needs you that says there's nothing: "Nothing.", "- None", "n/a". */
export const emptyNote = (note: string) => !note.trim() || /^[-*•\s]*(nothing|none|n\/a|—|-)[\s.!:;)—-]*$/i.test(note.trim());

/** A message that only answers decisions: "1 A, 2 B", or lines said
 *  against earlier replies. */
export function onlyAnswers(text: string): boolean {
  const rest = text
    .replace(/^About your reply that starts ".+": [^\n]+$/gm, "")
    .replace(new RegExp(`^\\d{1,2}: ${DECLINE}$`, "gm"), "")
    .replace(/\b\d{1,2}\s*(?:[A-Za-z]|decline)\b/g, "")
    .replace(/\band\b|[,.;&\s]/gi, "");
  return !rest && text.trim() !== "";
}
