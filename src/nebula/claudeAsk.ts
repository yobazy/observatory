// Claude Code's question card (AskUserQuestion) as 2.1.358 draws it, read off
// its screen. It used to end in "Chat about this" (question.ts putToYou);
// now it opens with "Ask" and its questions' names, under a rule:
//
//   ──────────────────────────────────────────────
//     Ask  Runway ✔   Trade-offs   Submit          (one question: Ask · Runway)
//
//     Which would you accept?                      (behind a │ when it wraps)
//     ❯ 1. [ ] Contract
//              Six months.
//       2. [✔] Type something else                 (your own words, once typed)
//          Next                                    (or Submit; only with boxes)
//     +1 more option                               (what a short terminal hides)
//
//     ↑/↓ to navigate · space to toggle · esc to cancel
import type { Choice, Question } from "./question.ts";
import { RULE } from "./tallPrompt.ts";

const HEAD = /^\s*Ask(?: · (\S.*)|(?:\s{2,}| (?=▸))(\S.*))$/;
const ROW = /^\s*([❯↑↓])?\s*(\d{1,2})\. (?:\[(.)\] )?(.+)$/;
/** Where a row's number is: one in a note sits further in. */
const numberAt = (l: string) => l.search(/\d/);
const ONWARD = /^\s*(❯)?\s+(Next|Submit)$/;
/** What a short terminal leaves out: rows off its top, choices off its end. */
const MORE = /^\s*(?=[↑+]\s?\d)(?:↑ \d+ more lines?)?(?: · )?(?:\+(\d+) more options?)?$/;
const FOOT = /^\s*(?:↑\/↓|enter|space) to /;
/** With a draft in its message box, the card takes no keys: they'd be typed
 *  into the draft. */
const LOCKED = /^\s*Send or clear your message to answer\b/;
const REVIEW = "Submit answers";
const [UP, DOWN] = ["\x1b[A", "\x1b[B"];
/** Before the current question's name, once read off its colours. */
const NOW = "▸";

/** One of a card's questions, or its last page, where the answers are sent. */
export interface Step {
  label: string;
  answered: boolean;
  /** The one on screen. On none of them when its colours couldn't be read. */
  now: boolean;
}

/** A terminal cell, as xterm has it. */
type Cell = { isInverse(): number };

/** `rows` with ▸ before the card's current question, which it shows only by
 *  swapping that name's colours. `cell` gives a row's column. */
export function markStep(rows: string[], cell: (row: number, col: number) => Cell | undefined): string[] {
  let at = rows.length - 1;
  while (at > 0 && !(/^\s*Ask {2}\S/.test(rows[at]) && RULE.test(rows[at - 1]))) at--;
  if (at <= 0) return rows;
  // A narrow terminal wraps the names onto rows of their own.
  for (; at < rows.length && rows[at].trim(); at++) {
    const text = rows[at];
    for (let col = 0; col < text.length - 1; col++) {
      if (text[col] !== " " || text[col + 1] === " " || !cell(at, col)?.isInverse()) continue;
      const out = [...rows];
      out[at] = `${text.slice(0, col)}${NOW}${text.slice(col + 1)}`;
      return out;
    }
  }
  return rows;
}

/** Where you are in a card, in words. Its last page is no question. */
export function stepLine(steps: Step[]): string {
  const count = steps.length - 1;
  const at = steps.findIndex((s) => s.now);
  if (at === count) return "Check your answers";
  return at < 0 ? `${count} questions` : `Question ${at + 1} of ${count}`;
}

/** The card on `screen`: undefined when there's none, null when there is but
 *  it can't be answered with keys as it stands (it's locked, or your own
 *  answer is being typed on it). */
export function claudeAsk(screen: string[]): Question | null | undefined {
  let top = screen.length - 1;
  while (top > 0 && !(HEAD.test(screen[top]) && RULE.test(screen[top - 1]))) top--;
  if (top <= 0) return undefined;
  const rows = screen.slice(top).map((l) => l.trimEnd());
  const first = rows.findIndex((l) => ROW.test(l));
  if (first < 0) return undefined;
  const foot = rows.findIndex((l, n) => n > first && (FOOT.test(l) || LOCKED.test(l)));
  if (foot < 0) return undefined;
  if (LOCKED.test(rows[foot])) return null;
  // Its hints are the last thing on screen, wrapped in a narrow one.
  if (!/\besc\s+to\s+cancel$/.test(rows.slice(foot).filter(Boolean).join(" "))) return undefined;

  const choices: (Choice & { under: string[] })[] = [];
  let onward: { label: string; marked: boolean } | null = null;
  let more = 0;
  for (const l of rows.slice(first, foot)) {
    const row = ROW.exec(l);
    const last = choices[choices.length - 1];
    if (row && (!last || (Number(row[2]) === Number(last.key) + 1 && numberAt(l) === numberAt(rows[first])))) {
      const box = row[3];
      choices.push({ key: row[2], label: row[4], selected: row[1] === "❯", ...(box ? { checked: box !== " " } : {}), under: [] });
    } else if (last?.checked !== undefined && ONWARD.test(l)) {
      const [, mark, label] = ONWARD.exec(l)!;
      onward = { label, marked: !!mark };
    } else if (MORE.test(l)) more = Number(MORE.exec(l)![1] ?? 0);
    else if (l) last.under.push(l.trim());
  }

  const [, , several] = HEAD.exec(rows[0])!;
  // Several questions' names wrap in a narrow terminal, up to a blank row.
  const gap = rows.indexOf("");
  const inHead = several && gap > 0 && gap < first ? gap : 1;
  const names = several ? [several, ...rows.slice(1, inHead)].flatMap((l) => l.replace(NOW, `  ${NOW}`).trim().split(/\s{2,}/)) : [];
  const steps = names.map((name): Step => {
    const label = name.replace(NOW, "");
    return { label: label.replace(/\s*✔$/, ""), answered: label.endsWith("✔"), now: name.startsWith(NOW) };
  });
  const form = several ? { steps } : {};
  const said = rows.slice(inHead, first).map((l) => l.replace(/^\s*│\s?/, "").trim()).filter(Boolean);
  if (choices[0].label === REVIEW)
    return { prompt: "Submit these answers?", detail: said, ...form, choices: choices.map(({ under: _, ...c }) => c) };

  // The last row is for your own words, unless it's one of those hidden.
  const own = more > Number(choices[0].key) - 1 ? -1 : choices.length - 1;
  const at = choices.findIndex((c) => c.selected);
  // On your own line, digits would land in your answer, not pick a choice.
  if ((at < 0 && !onward?.marked) || (own >= 0 && at === own)) return null;
  const asked = choices.map(({ under, ...c }, n): Choice => {
    const typed = n === own;
    // With the mark on Next, digits do nothing: go up to the box instead. To
    // your own row by arrows too, since its digit would untick your words.
    const byArrows = onward?.marked ? Array<string>(choices.length - n).fill(UP) : typed && onward ? Array<string>(n - at).fill(DOWN) : null;
    return {
      ...c,
      ...(typed ? { label: [c.label, ...under].join(" "), typed } : under.length ? { note: under.join(" ") } : {}),
      ...(byArrows ? { keys: typed ? byArrows : [...byArrows, " "] } : {}),
      ...(several || typed || c.checked !== undefined ? { stays: true } : {}),
    };
  });
  if (onward) {
    const hidden = own < 0 ? more - (Number(choices[0].key) - 1) : 0;
    const down = onward.marked ? 0 : choices.length - at + hidden;
    asked.push({
      key: "next",
      label: onward.label,
      selected: onward.marked,
      keys: [...Array<string>(down).fill(DOWN), "\r"],
      ...(several ? { stays: true } : {}),
    });
  }
  return { prompt: said.join(" "), ...(more ? { detail: [`${more} more in the terminal`] } : {}), ...form, choices: asked };
}
