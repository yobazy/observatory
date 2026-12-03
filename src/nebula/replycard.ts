// A reply read as a card, for the reader view: a bold first line as its
// headline, a line of status dots as chips, a "Needs you" (or "Decisions")
// list whose lettered options become buttons, "Details" folded away, and
// the closing "Safe to close" line set apart at the foot. Anything the
// reply doesn't say that way stays as prose, so a reply written any other
// way reads as it always did. Kept free of the app so its tests run under
// plain Node.

import { saysRunning } from "./checkin.ts";

export type Tone = "done" | "wait" | "bad" | "idle";

export interface Chip {
  tone: Tone;
  text: string;
}

export interface Option {
  letter: string;
  label: string;
  /** Written all in bold, "**A today**": the reply's own pick. */
  bold?: boolean;
}

/** "**A today**" bolds the whole option, letter and label, to mark it as the
 *  pick; the label read after the letter then ends in the closing bold. */
function boldWhole(written: string, letter: string, label: string): Option | null {
  const mark = /^(\*\*|__)/.exec(written.trim())?.[1];
  if (!mark || !label.endsWith(mark) || label.slice(0, -2).includes(mark)) return null;
  const inner = label.slice(0, -2).trim();
  return inner ? { letter, label: inner, bold: true } : null;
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
  /** Absolute paths of the images the reply names, in order. */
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

// One option's letter and label, however a reply writes it: "A today",
// "A: today", "A · today", "A) today", "**A** today" or "**A (recommended):** today".
const OPTION = /^(?:\*\*|__)?([A-Z])(\s*\([^)]*\))?(?:\s*[:.)·–—-])?(?:\*\*|__)?(?:\s*[:.)·–—-])?\s+(\S.*)$/;
// An option on a line of its own under the question: "  - A: today" or
// "  - **A (recommended):** today". The letter needs punctuation or bold
// after it, so prose like "A lot" isn't one.
const OPTION_LINE = /^\s*(?:[-*]\s+)?(\*\*|__)?([A-Z])(\s*\([^)]*\))?(\s*[:.)·–—-])?(\*\*|__)?(\s*[:.)·–—-])?\s+(\S.*)$/;

function readOptionLine(line: string): Option | null {
  const m = OPTION_LINE.exec(line);
  if (m?.[1] && !m[5]) {
    const whole = boldWhole(line.replace(/^\s*[-*]\s+/, ""), m[2], m[7].trim());
    if (whole) return m[3] ? { ...whole, label: `${m[3].trim()} ${whole.label}` } : whole;
  }
  // A bullet marks it as an option too: "  - A today".
  const bulleted = /^\s*[-*]\s/.test(line);
  if (!m || (m[1] ?? "") !== (m[5] ?? "") || !(m[1] || m[4] || m[6] || bulleted)) return null;
  const aside = m[3]?.trim();
  return { letter: m[2], label: aside ? `${aside} ${m[7].trim()}` : m[7].trim() };
}

/** Split on the " · " between options, but not one inside brackets or
 *  quotes: "C stub ("ADMIT ONE · DOORS 10 PM")" is one option. */
function splitDots(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') quoted = !quoted;
    else if (c === "“") quoted = true;
    else if (c === "”") quoted = false;
    else if ("([".includes(c)) depth++;
    else if (")]".includes(c)) depth = Math.max(0, depth - 1);
    else if (c === "·" && !depth && !quoted && /\s/.test(s[i - 1] ?? "") && /\s/.test(s[i + 1] ?? "")) {
      out.push(s.slice(from, i));
      from = i + 1;
    }
  }
  return [...out, s.slice(from)].map((p) => p.trim()).filter(Boolean);
}

/** Where the last option's label ends and prose about the choice begins:
 *  "D marquee (a venue strip). I'd go with C." ends at the first sentence
 *  outside brackets. */
function sentenceEnd(s: string): number {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if ("([".includes(c)) depth++;
    else if (")]".includes(c)) depth = Math.max(0, depth - 1);
    else if (!depth && ".!?".includes(c) && /^\s+[A-Z"“*_]/.test(s.slice(i + 1, i + 4))) return i + 1;
  }
  return -1;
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

/** The close verdict a reply ends on, from its last line. */
export function readVerdict(text: string): Chip | null {
  const last = text.trimEnd().split("\n").pop();
  return last ? verdictOf(last) : null;
}
// A numbered decision, also as a bullet or with its number in bold:
// "2. Ship today?", "- 2. Ship today?", "- **2. Ship today?** A …".
const ITEM = /^\s*(?:[-*]\s+)?(\*\*|__)?(\d+)[.)]\s+(.+)$/;
const IMAGE = /(?:^|[\s`("'[])(\/[^\s`)"'\]]+\.(?:png|jpe?g|gif|webp|svg|avif))/gi;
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

export function readCard(text: string): Card {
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
      if (leadIn) listed.set(open, { at: note.length, lines: [line] });
    } else if (open && opt && opt.letter === String.fromCharCode(65 + open.options.length)) {
      open.options.push(opt);
      lined.set(open, [...(lined.get(open) ?? []), line]);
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
    for (const o of a.options) if (!o.label) o.label = labelFrom(paras.join("\n"), o.letter);
  }
  // The lead-in's list goes back under it, last first so the places hold.
  for (const a of [...asks].reverse()) {
    const at = listed.get(a);
    if (!at || a.options.length || a.text.includes("?")) continue;
    note.splice(at.at, 0, ...at.lines);
    asks.splice(asks.indexOf(a), 1);
  }

  const details = sections.details.join("\n").trim();
  const images = [...new Set([...text.matchAll(IMAGE)].map((m) => m[1]))];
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

/** The answers a message opens with and what it says after them. */
function leadingAnswers(text: string): { picks: Record<number, string>; rest: string } {
  // "1 A, 2 B", and the ways dictation writes it: "1a 2b", "1: A and 2: B".
  // Read one pair at a time, so a long message can't make it backtrack.
  const pair = /\s*(?:[,;]\s*)?(?:and\s+)?(\d+)[ \t]*(?::[ \t]*)?([a-z])(?![a-z]|\.[a-z])/iy;
  const out: Record<number, string> = {};
  let at = 0;
  let count = 0;
  for (let m: RegExpExecArray | null; ((pair.lastIndex = at), (m = pair.exec(text))); at = pair.lastIndex, count++)
    out[Number(m[1])] = m[2].toUpperCase();
  // Two answers or more can run into whatever else you said; one alone needs
  // punctuation or the end after it, so "3D printing" isn't an answer.
  const rest = text.slice(at);
  return count && (/^\s*($|[.;,!\n])/.test(rest) || (count >= 2 && /^\s/.test(rest)))
    ? { picks: out, rest: rest.replace(/^\s*[.;,!]?\s*/, "") }
    : { picks: {}, rest: text };
}

/** The answers you're typing or dictating into the box ("2 a, 3 b"), as
 *  taps on the card they answer, with the rest of what you said. Only
 *  answers the card offers count; anything else leaves the text alone. */
export function typedAnswers(card: Card | null, text: string): { picks: Record<number, string>; rest: string } {
  const got = card?.asks.length ? leadingAnswers(text) : { picks: {}, rest: text };
  const known = Object.entries(got.picks).every(([n, l]) => card!.asks.some((a) => a.n === Number(n) && a.options.some((o) => o.letter === l)));
  return Object.keys(got.picks).length && known ? got : { picks: {}, rest: text };
}

// An option the reply marks as its pick: "(recommended)", "*(my pick)*",
// "(recommended; ships now)", in brackets anywhere in its label…
const MARKED = /\((?:recommended|my pick)(?:[;,:][^)]*)?\)/i;
// …or said at its end: "today, my pick", "today — recommended".
const ENDS_MARKED = /(?:,|\s[—–-])\s*(?:\*|_)?(?:recommended|my pick)(?:\*|_)?\.?\s*$/i;

/** What Decline answers a decision with, as a written-in answer: "2: decline". */
export const DECLINE = "decline";

/** The answers a card recommends, for the reply box to offer: what follows
 *  "I'd pick" (or "I'd go with", "I recommend"), else each question's
 *  "(recommended)" or all-bold option. Empty when it recommends nothing. */
export function suggested(card: Card): Record<number, string> {
  const said =
    /\bI(?:'d| would)?\s+(?:pick|go with|recommend|lean(?: towards?)?)\s+(.+)/i.exec(`${card.asksNote}\n${card.body}`) ??
    // "My picks: 1A, 2B", "My pick is 1A."
    /\bmy picks?(?:\s+(?:is|are|would be))?\s*[:-]?\s+(.+)/i.exec(`${card.asksNote}\n${card.body}`);
  const picked = said ? answersIn(said[1].replace(/\*\*|__/g, "")) : {};
  const known = Object.entries(picked).filter(([n, l]) => card.asks.some((a) => a.n === Number(n) && a.options.some((o) => o.letter === l)));
  if (known.length) return Object.fromEntries(known.map(([n, l]) => [Number(n), l]));
  const out: Record<number, string> = {};
  for (const a of card.asks) {
    // "I'd go with **C**." said under the question itself, or "(my pick: C)".
    const own =
      /\bI(?:'d| would)?\s+(?:pick|go with|recommend|lean(?: towards?)?)\s+(?:\*\*|__)?([A-Z])\b/.exec(a.text) ??
      /\b(?:[Mm]y pick|[Rr]ecommended)(?:\s+is\s*|\s*:\s*)(?:\*\*|__)?([A-Z])(?![\w-])/.exec(a.text);
    if (own && a.options.some((o) => o.letter === own[1])) {
      out[a.n] = own[1];
      continue;
    }
    // "(recommended)", also with a reason after it: "(recommended; ships now)",
    // or "*(my pick)*" anywhere in the option.
    const rec = a.options.find((o) => MARKED.test(o.label) || ENDS_MARKED.test(o.label));
    if (rec) out[a.n] = rec.letter;
    // "**B Monday**": the one option written all in bold.
    const bold = a.options.filter((o) => o.bold);
    if (!rec && bold.length === 1) out[a.n] = bold[0].letter;
  }
  return out;
}

/** Decisions earlier replies asked that the message after them didn't
 *  answer, newest last, for the reader to keep in view. The latest reply's
 *  own are on its card, so they don't count. */
/** What "Catch me up" sends: a fresh card restating every decision still
 *  open in the thread, so the earlier ones it replaces can be put away. */
export const CATCH_UP =
  "Catch me up: where does this thread stand now? Reply as a card: what's done, what's still running or waiting, and under Needs you every decision from this thread that's still open, numbered from 1 with lettered options. Leave out the ones I've answered or that no longer matter.";

export function openDecisions(
  entries: { n: number; kind: string; text: string }[],
  latest: number,
): { entry: number; quote: string; asks: Ask[] }[] {
  const out: { entry: number; quote: string; asks: Ask[] }[] = [];
  let pending: { entry: number; quote: string; asks: Ask[] } | null = null;
  for (const e of entries) {
    if (e.kind === "claude") {
      const asks = readCard(e.text).asks.filter((a) => a.options.length);
      if (asks.length && e.n !== latest) pending = { entry: e.n, quote: replyQuote(e.text), asks };
    } else if (e.kind === "you" && e.text.trim() === CATCH_UP) {
      // The reply to it says again whatever is still open.
      out.length = 0;
      pending = null;
      continue;
    } else if (e.kind === "you") {
      // "About your reply that starts "…": 2 B" answers an earlier one.
      for (const m of e.text.matchAll(/^About your reply that starts "(.+)": ([^\n]+)$/gm)) {
        const said = answersSaid(m[2]);
        for (const o of out) if (o.quote === m[1]) o.asks = o.asks.filter((a) => !said[a.n]);
      }
    }
    if (e.kind === "you" && pending) {
      // A message pointing at a reply says which first, then the answers.
      const said = answersSaid(e.text);
      const got = Object.keys(said).length ? said : answersSaid(e.text.split(/\n\s*\n/).slice(1).join("\n\n"));
      const left = pending.asks.filter((a) => !got[a.n]);
      if (left.length) out.push({ ...pending, asks: left });
      pending = null;
    }
  }
  // One a later reply asks again lives on there, as the newest version.
  const marks: ReturnType<typeof revisions> = out.length ? revisions(entries) : new Map();
  return out.map((o) => ({ ...o, asks: o.asks.filter((a) => marks.get(o.entry)?.[a.n] !== "superseded") })).filter((o) => o.asks.length);
}

/** What "Reply about this" sends: the passage you selected in a reply,
 *  quoted, then what you said about it. */
export function passageText(passage: string, said: string, max = 600): string {
  const clipped = passage.trim().length > max ? `${passage.trim().slice(0, max - 1).trimEnd()}…` : passage.trim();
  const quoted = clipped
    .split("\n")
    .map((l) => `> ${l}`.trimEnd())
    .join("\n");
  return `About this part of your reply:\n${quoted}\n\n${said.trim()}`;
}

/** The thread's turns for the outline beside it: each of your messages,
 *  and how the last reply to it ended (its verdict, else its worst chip). */
export function turnsOf(entries: { n: number; kind: string; text: string }[]): { n: number; prompt: string; tone: Tone | null }[] {
  const out: { n: number; prompt: string; tone: Tone | null }[] = [];
  for (const e of entries) {
    if (e.kind === "you") out.push({ n: e.n, prompt: replyQuote(e.text, 60), tone: null });
    else if (e.kind === "claude" && out.length) {
      const c = readCard(e.text);
      const worst = (["bad", "wait", "done", "idle"] as Tone[]).find((t) => c.chips.some((x) => x.tone === t)) ?? null;
      const tone = c.verdict?.tone ?? worst;
      if (tone) out[out.length - 1].tone = tone;
    }
  }
  return out;
}

/** A reply's two pictures as before and after, when it says which is which:
 *  by their names ("reader-before.png") or on the lines naming them. */
export function beforeAfter(images: string[], text: string): [string, string] | null {
  if (images.length !== 2) return null;
  const said = (p: string) => {
    const name = p.split("/").pop() ?? p;
    const line = text.split("\n").find((l) => l.includes(p)) ?? "";
    for (const where of [name, line]) {
      const before = /\bbefore\b/i.test(where.replace(/[-_.]/g, " "));
      const after = /\bafter\b/i.test(where.replace(/[-_.]/g, " "));
      if (before !== after) return before ? "before" : "after";
    }
    return null;
  };
  const [a, b] = images.map(said);
  if (a === "before" && b === "after") return [images[0], images[1]];
  if (a === "after" && b === "before") return [images[1], images[0]];
  return null;
}

/** A reply kept as a Markdown note: named after its headline (else its
 *  opening words), with where it came from in the note's properties. */
export function noteFor(text: string, from: { thread: string; project: string; date: string }): { name: string; body: string } {
  const card = readCard(text);
  const name = (card.headline ?? replyQuote(text, 80)).replace(/\*\*|__|`/g, "").replace(/[.:]+$/, "").trim() || "Reply";
  const yaml = (s: string) => JSON.stringify(s);
  const body = ["---", "tags: [observatory]", `thread: ${yaml(from.thread)}`, `project: ${yaml(from.project)}`, `saved: ${from.date}`, "---", "", text.trim(), ""].join("\n");
  return { name, body };
}

/** What a thread waits on you for, as Decisions lists it. */
export interface Pending {
  /** Its latest reply. */
  n: number;
  card: Card;
  /** What you said that set this turn off, for remembering what it's about. */
  asked: string;
  /** Decisions earlier replies asked that you haven't answered. */
  earlier: ReturnType<typeof openDecisions>;
}

/** The question an ask is about, to know it again when a later reply asks
 *  it in fewer words: its bold lead, else its first sentence. */
const BOLD_LEAD = /^\s*(?:\*\*|__)(.+?)(?:\*\*|__)/;
const afterLead = (text: string) => text.replace(BOLD_LEAD, "");

function askKey(text: string): string {
  const bold = BOLD_LEAD.exec(text);
  const lead = bold ? bold[1] : (/^.*?[?.!:](?=\s|$)/.exec(text.trim())?.[0] ?? text);
  return lead.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

const sentences = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .split(/(?<=[.?!])\s+(?=[A-Z*_`"“(])/)
    .map((s) => s.trim())
    .filter(Boolean);

const bare = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The latest reply's decisions, each with what earlier replies said about
 *  the same question that it no longer does: the reason it's being asked,
 *  dropped as the question is asked again and again. The first time it was
 *  asked is where the why usually is; later askings add only where things
 *  stand. */
export function withBefore(card: Card, entries: { n: number; kind: string; text: string }[], n: number): Card {
  if (!card.asks.length) return card;
  const earlier = entries.filter((e) => e.kind === "claude" && e.n < n).map((e) => readCard(e.text).asks);
  const asks = card.asks.map((a) => {
    const key = askKey(a.text);
    if (!key) return a;
    const now = bare(a.text);
    for (const list of earlier)
      for (const b of list) {
        if (askKey(b.text) !== key) continue;
        // Past the question itself, which this one says already, and any
        // options it wrote out on a line of their own.
        const extra = sentences(afterLead(b.text))
          .slice(BOLD_LEAD.test(b.text) ? 0 : 1)
          .filter((s) => !/^(?:\*\*|__)?A\b.*·\s*(?:\*\*|__)?B\b/.test(s))
          .filter((s) => bare(s).length >= 12 && !now.includes(bare(s)));
        if (extra.length) return { ...a, before: extra.join(" ") };
      }
    return a;
  });
  return { ...card, asks };
}

/** Where each decision stands against the same question asked in other
 *  replies (matched as "When first asked:" matches them): by reply, then
 *  decision, "superseded" when a later reply asks it again, "revised" on
 *  the newest asking of one asked before. One asked once isn't listed. */
export function revisions(entries: { n: number; kind: string; text: string }[]): Map<number, Record<number, "revised" | "superseded">> {
  const asked = entries
    .filter((e) => e.kind === "claude")
    .map((e) => ({ entry: e.n, asks: readCard(e.text).asks.filter((a) => a.options.length).map((a) => ({ n: a.n, key: askKey(a.text) })) }));
  // The newest asking of each question, and how many replies asked it.
  const newest = new Map<string, { entry: number; n: number }>();
  const replies = new Map<string, Set<number>>();
  for (const r of asked)
    for (const a of r.asks) {
      if (!a.key) continue;
      newest.set(a.key, { entry: r.entry, n: a.n });
      replies.set(a.key, (replies.get(a.key) ?? new Set()).add(r.entry));
    }
  const out = new Map<number, Record<number, "revised" | "superseded">>();
  for (const r of asked)
    for (const a of r.asks) {
      if (!a.key || replies.get(a.key)!.size < 2) continue;
      const last = newest.get(a.key)!;
      const mark = last.entry !== r.entry ? "superseded" : last.n === a.n ? "revised" : null;
      if (mark) out.set(r.entry, { ...out.get(r.entry), [a.n]: mark });
    }
  return out;
}

/** The card with its decisions marked as `revisions` read them. */
export function withRevisions(card: Card, marks: Record<number, "revised" | "superseded"> | undefined): Card {
  if (!marks) return card;
  const asks = card.asks.map((a) => (marks[a.n] ? { ...a, [marks[a.n]]: true } : a));
  return { ...card, asks };
}

/** Which version of a decision was on screen when you picked: the reply it
 *  was on, and its question and options as a hash. */
export interface Seen {
  entry: number;
  hash: string;
}

/** A decision's question and options as a short hash, blind to Markdown,
 *  case and spacing, so only a change in what it asks changes it. */
export function askHash(a: Ask): string {
  const said = [bare(a.text), ...a.options.map((o) => `${o.letter} ${bare(o.label)}`)].join("\n");
  // FNV-1a, 32 bits.
  let h = 0x811c9dc5;
  for (let i = 0; i < said.length; i++) h = Math.imul(h ^ said.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** The version of decision `n` on reply `entry`'s card, to keep with a pick. */
export function seenOf(card: Card, entry: number, n: number): Seen | null {
  const a = card.asks.find((x) => x.n === n);
  return a ? { entry, hash: askHash(a) } : null;
}

/** The decisions you picked on a version that isn't the one up now: the
 *  reply was replaced, a newer one came, or it asks differently. Their
 *  answers mustn't go; you pick again on what's there. Picks with no
 *  record of where they were made (typed ones) aren't checked. */
export function stalePicks(picks: Record<number, string>, seen: Record<number, Seen>, entry: number, card: Card | null): number[] {
  return Object.entries(picks)
    .filter(([n, l]) => l && seen[Number(n)])
    .filter(([n]) => {
      const was = seen[Number(n)];
      const now = card?.asks.find((a) => a.n === Number(n));
      return !now || was.entry !== entry || was.hash !== askHash(now);
    })
    .map(([n]) => Number(n));
}

/** What a thread is waiting on you to decide: its latest reply, when that
 *  has a Needs you and nothing you said came after it, with any decisions
 *  left open before it. Earlier ones alone count only while the latest
 *  reply keeps the thread open; one that says it's safe to close, or ends
 *  without a verdict, has moved past them. */
export function pendingCard(entries: { n: number; kind: string; text: string }[]): Pending | null {
  const last = [...entries].reverse().find((e) => e.kind === "claude" || e.kind === "you");
  if (!last || last.kind !== "claude") return null;
  const card = readCard(last.text);
  const open = card.verdict?.tone === "wait" || card.verdict?.tone === "bad";
  // A reply that says it's safe to close has moved past what was asked before.
  const earlier = card.verdict?.tone === "done" ? [] : openDecisions(entries, last.n);
  if (!asksYou(card) && !(earlier.length && open)) return null;
  const marked = withRevisions(withBefore(card, entries, last.n), revisions(entries).get(last.n));
  return { n: last.n, card: marked, asked: askedBefore(entries, last.n), earlier };
}

/** What set a turn off: the last thing you said before entry `n` that
 *  wasn't only answers to decisions. */
export function askedBefore(entries: { n: number; kind: string; text: string }[], n: number): string {
  return [...entries].reverse().find((e) => e.kind === "you" && e.n < n && !onlyAnswers(e.text))?.text ?? "";
}

/** What a thread stopped on to ask in its terminal: what you asked, and
 *  the last thing it said before the prompt came up. */
export function promptContext(entries: { n: number; kind: string; text: string }[]): { asked: string; said: string } {
  const asked = [...entries].reverse().find((e) => e.kind === "you" && !onlyAnswers(e.text));
  // Only what it said since you last spoke: the card you just answered
  // isn't where it stands now.
  const lastYou = [...entries].reverse().find((e) => e.kind === "you")?.n ?? -1;
  const said = [...entries].reverse().find((e) => e.kind === "claude" && e.n > lastYou);
  return { asked: asked?.text ?? "", said: said?.text ?? "" };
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
function onlyAnswers(text: string): boolean {
  const rest = text
    .replace(/^About your reply that starts ".+": [^\n]+$/gm, "")
    .replace(new RegExp(`^\\d{1,2}: ${DECLINE}$`, "gm"), "")
    .replace(/\b\d{1,2}\s*[A-Za-z]\b/g, "")
    .replace(/\band\b|[,.;&\s]/gi, "");
  return !rest && text.trim() !== "";
}
