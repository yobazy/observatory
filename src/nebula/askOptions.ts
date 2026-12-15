// One lettered option of a decision, as a reply writes it (replycard.ts
// reads the decisions): its letter, its label, and what picking it does
// when the reply says so after a dash, a colon or on an indented line under
// it. Kept free of the app so its tests run under plain Node.

export interface Option {
  letter: string;
  /** What it is, short: "Ship today". */
  label: string;
  /** What picking it does, when the reply says: "tag and publish now". */
  detail?: string;
  /** Written all in bold, "**A today**": the reply's own pick. */
  bold?: boolean;
}

/** "**A today**" bolds the whole option, letter and label, to mark it as the
 *  pick; the label read after the letter then ends in the closing bold. */
export function boldWhole(written: string, letter: string, label: string): Option | null {
  const mark = /^(\*\*|__)/.exec(written.trim())?.[1];
  if (!mark || !label.endsWith(mark) || label.slice(0, -2).includes(mark)) return null;
  const inner = label.slice(0, -2).trim();
  return inner ? { letter, label: inner, bold: true } : null;
}

// One option's letter and label, however a reply writes it: "A today",
// "A: today", "A · today", "A) today", "**A** today" or "**A (recommended):** today".
export const OPTION = /^(?:\*\*|__)?([A-Z])(\s*\([^)]*\))?(?:\s*[:.)·–—-])?(?:\*\*|__)?(?:\s*[:.)·–—-])?\s+(\S.*)$/;
// An option on a line of its own under the question: "  - A: today" or
// "  - **A (recommended):** today". The letter needs punctuation or bold
// after it, so prose like "A lot" isn't one.
const OPTION_LINE = /^\s*(?:[-*]\s+)?(\*\*|__)?([A-Z])(\s*\([^)]*\))?(\s*[:.)·–—-])?(\*\*|__)?(\s*[:.)·–—-])?\s+(\S.*)$/;

export function readOptionLine(line: string): Option | null {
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
export function splitDots(s: string): string[] {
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
export function sentenceEnd(s: string): number {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if ("([".includes(c)) depth++;
    else if (")]".includes(c)) depth = Math.max(0, depth - 1);
    else if (!depth && ".!?".includes(c) && /^\s+[A-Z"“*_]/.test(s.slice(i + 1, i + 4))) return i + 1;
  }
  return -1;
}

// Up to here an option's opening reads as its label; past it, the whole
// text is the label.
const SHORT = 60;
const SEPARATORS = [" — ", " – ", " - ", ": "];
// A separator that only marks the pick, "today — recommended", leaves it whole.
const MARK_ONLY = /^(?:\*|_)?(?:recommended|my pick)(?:\*|_)?\.?$/i;

/** "Ship today: tag and publish now" as its label and what picking it does:
 *  split at the first " — ", " - " or ": " outside brackets, quotes, code and
 *  bold, when what's before it is under 60 characters. Else all label. */
export function splitDetail(text: string): { label: string; detail?: string } {
  let depth = 0;
  let quoted = false;
  let code = false;
  let bold = false;
  for (let i = 0; i < Math.min(text.length, SHORT); i++) {
    const c = text[i];
    if (c === "`") code = !code;
    else if (code) continue;
    else if (text.startsWith("**", i) || text.startsWith("__", i)) {
      bold = !bold;
      i++;
    } else if (c === '"') quoted = !quoted;
    else if (c === "“") quoted = true;
    else if (c === "”") quoted = false;
    else if ("([".includes(c)) depth++;
    else if (")]".includes(c)) depth = Math.max(0, depth - 1);
    else if (!depth && !quoted && !bold) {
      const sep = SEPARATORS.find((s) => text.startsWith(s, i));
      if (!sep) continue;
      // The first separator decides, whichever way.
      const label = text.slice(0, i).trim();
      const detail = text.slice(i + sep.length).trim();
      return label && detail && !MARK_ONLY.test(detail) ? { label, detail } : { label: text };
    }
  }
  return { label: text };
}

/** Splits an option's label into label and detail in place, ahead of any
 *  detail it already took from the lines under it. */
export function splitOption(o: Option): void {
  const got = splitDetail(o.label);
  if (got.detail === undefined) return;
  o.label = got.label;
  o.detail = o.detail ? `${got.detail} ${o.detail}` : got.detail;
}

const indent = (line: string) => /^\s*/.exec(line)![0].length;

/** A line indented under an option written on a line of its own, "  - A Ship
 *  today" then "      tag and publish now", says what picking it does: it
 *  joins the option's detail, unless the option is too long to be a label.
 *  False leaves the line to be read as it was. */
export function detailUnder(o: Option, optionLine: string, line: string): boolean {
  if (indent(line) <= indent(optionLine) || splitDetail(o.label).label.length >= SHORT) return false;
  o.detail = o.detail ? `${o.detail} ${line.trim()}` : line.trim();
  return true;
}

/** The whole option, label and detail, for wherever it shows as one line. */
export const optionText = (o: Option) => (o.detail ? `${o.label} — ${o.detail}` : o.label);
