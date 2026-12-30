// A question with numbered choices at the bottom of an agent's screen — a
// permission prompt — read from the screen's plain lines (screen.ts gets
// them). Kept apart from the reading so it can be tested on its own.
import { CUT, DASHES, isTall, RULE } from "./tallPrompt.ts";
import { type AskPanel, GUTTER, panelOn } from "./askPanel.ts";
import { claudeAsk, type Step } from "./claudeAsk.ts";
import { openCodeAsk } from "./openCodeAsk.ts";

export interface Choice {
  /** What to type to pick it, or its place in a row of choices. */
  key: string;
  label: string;
  selected: boolean;
  /** The keys to press in turn to pick it, when typing `key` doesn't: a
   *  choice in a row is reached by arrow keys, then Enter. */
  keys?: string[];
  /** The explanation under it, in a question an agent put to you. */
  note?: string;
  /** Its box, ticked or not, when the question lets you pick several. */
  checked?: boolean;
  /** Picking it leaves the prompt up, on another step or with a box ticked,
   *  so the session is still waiting on you. */
  stays?: boolean;
  /** It opens a line to type your own answer on, in the terminal. */
  typed?: boolean;
}

export interface Question {
  /** The question's own line(s), above the choices. */
  prompt: string;
  /** What it's asking about, when the prompt sits in a panel that says:
   *  Claude Code's "Bash command" and the command, above "Do you want to
   *  proceed?". Blank rows between paragraphs stay as "". */
  detail?: string[];
  /** That panel in its parts, when Claude Code ruled them off: what a card
   *  says in words is read from these (askCard.ts). */
  panel?: AskPanel;
  /** What tells it from the next one worded the same, where that's known: a
   *  choice made for one is never sent to another. */
  about?: string;
  /** The questions of the card it's one of, and its last page, in order. */
  steps?: Step[];
  choices: Choice[];
}

/** What a question says, to tell when another has taken its place. */
export const askKey = (q: Question): string => JSON.stringify([q.prompt, q.about ?? "", q.detail ?? [], q.choices.map((c) => c.label)]);

/** `choice` of `q` as the screen has it now, or null once it asks something
 *  else: the same words over another command are another question. */
export function stillThere(now: Question | null, q: Question, choice: Choice): Choice | null {
  if (!now || now.prompt !== q.prompt || now.about !== q.about || now.detail?.join("\n") !== q.detail?.join("\n")) return null;
  return now.choices.find((c) => c.key === choice.key && c.label === choice.label) ?? null;
}

/** Box-drawing edges and the marks a picker puts before its current row. */
const EDGE = /^[\s│┃|╭╰╮╯─]+|[\s│┃|╭╰╮╯─]+$/g;
const CHOICE = /^([❯›>▶●]\s*)?(\d{1,2})[.)]\s+(.+)$/;
/** The last row of a question an agent put to you, under a rule of its own. */
const CHAT = "Chat about this";
/** That row when its choices have previews: no number, and only ↓ reaches it. */
const CHAT_ROW = /^(?:[❯›▶]\s*)?Chat about this$/;
/** The notes row of a preview form, while its line is closed. */
const NOTES_HINT = "press n to add notes";
const NOTES = /(?:^|\s{2,})Notes: press n to add notes$/;
/** A choice's preview box, to the right of its row. */
const BOXED = /\s{2,}[┌│├└].*$/;
/** A box before a choice's label, when the question lets you pick several. */
const BOX = /^\[(.)\]\s+(.+)$/;
/** The row of tabs above such a question, one box per question. */
const TABS = /^(?:←\s*)?[☐☒]/;

/** The screen without the blank rows under its last text: a short session
 *  draws its prompt partway down a tall pane, not on the bottom row. */
function upToText(lines: string[]): string[] {
  let n = lines.length;
  while (n > 0 && !lines[n - 1].replace(EDGE, "")) n--;
  return lines.slice(0, n);
}

/** The numbered choices at the bottom of a screen, as Claude Code, Codex and
 *  friends draw a permission prompt: "❯ 1. Yes", "2. No, and tell me…". Only
 *  a run numbered 1, 2, 3… in the last rows counts, so a numbered list in
 *  the agent's prose above doesn't. */
export function findQuestion(screen: string[]): Question | null {
  const card = claudeAsk(screen);
  const q = card !== undefined ? card : (openCodeAsk(screen) ?? previewed(screen) ?? numbered(screen) ?? inRow(screen) ?? stacked(screen));
  return q && atLimit(q) ? null : q;
}

/** Claude Code's menu at a usage limit. It's no question to answer from a
 *  card: it closes by itself once there's room (limitGate.ts), and two of its
 *  rows cost money, so those are picked only in the terminal. */
const atLimit = (q: Question) =>
  q.choices.some((c) => /^Stop and wait for\s+limit/.test(c.label)) || (/^[\s▔─]*What do you want to do\?$/.test(q.prompt) && q.choices.some((c) => /usage credits|^Upgrade your plan/.test(c.label)));

function numbered(screen: string[]): Question | null {
  const lines = upToText(screen);
  const rows = lines.map((l) => l.replace(EDGE, ""));
  let end = rows.length - 1;
  // Footer hints ("Esc to cancel · Tab to amend") may sit under the choices.
  let skipped = 0;
  while (end >= 0 && !CHOICE.test(rows[end]) && skipped < 6) {
    end--;
    skipped++;
  }
  if (end < 0 || !CHOICE.test(rows[end])) return null;
  const choices: Choice[] = [];
  // Rows a label wrapped onto, or a note under it, waiting for the choice
  // above them, and those rows for each choice.
  let wrapped: string[] = [];
  const under: string[][] = [];
  let i = end;
  for (; i >= 0; i--) {
    const m = rows[i].match(CHOICE);
    if (!m) {
      // A choice's label may wrap onto a few rows of its own, and a rule
      // may part the last choice from the rest: keep going if the choice
      // before this one sits just above.
      const rule = RULE.test(lines[i]);
      const want = String(Number(choices[0].key) - 1);
      if ((rows[i].trim() || rule) && choiceAbove(lines, rows, i, want)) {
        if (!rule) wrapped.unshift(rows[i].trim());
        continue;
      }
      break;
    }
    choices.unshift({ key: m[2], label: m[3].trim(), selected: !!m[1] });
    under.unshift(wrapped);
    wrapped = [];
  }
  const asked = choices[choices.length - 1]?.label === CHAT;
  if (!asked) choices.forEach((c, n) => (c.label = [c.label, ...under[n]].join(" ")));
  // The last choice's label may wrap too, onto rows the footer skip above
  // passed over: rows indented exactly to where its label starts.
  const lastRaw = lines[end].replace(/^[│┃|]/, "");
  const labelAt = lastRaw.search(/\S/) >= 0 ? lastRaw.indexOf(choices[choices.length - 1]?.label.split(" ")[0] ?? "\u0000") : -1;
  if (labelAt > 0) {
    for (let j = end + 1; j < lines.length; j++) {
      const raw = lines[j].replace(/^[│┃|]/, "");
      if (!raw.trim() || raw.search(/\S/) !== labelAt) break;
      choices[choices.length - 1].label += ` ${raw.trim().replace(EDGE, "")}`;
    }
  }
  if (!choices.length || choices[0].key !== "1") return null;
  if (!choices.every((c, n) => Number(c.key) === n + 1)) return null;
  // A picker marks exactly one row as current; a numbered list in prose
  // marks none. An agent's own question can have its mark on the row under
  // the numbers instead.
  const marked = choices.filter((c) => c.selected).length;
  if (marked > 1 || (!marked && !asked)) return null;
  const [prompt, j] = textAbove(rows, i, asked ? 8 : 3, asked ? undefined : lines);
  const detail = panelAbove(lines, rows, j, asked);
  if (asked) return putToYou(prompt, detail, choices, under);
  const panel = panelOn(lines, j);
  return { prompt, ...(detail ? { detail } : {}), ...(panel ? { panel } : {}), choices };
}

/** The paragraph ending at or above row `from`, up to `most` rows of it, and
 *  the row above where it stopped. Given the screen's own `lines`, a row
 *  behind a bar is the panel's, not the question's. */
function textAbove(rows: string[], from: number, most: number, lines?: string[]): [string, number] {
  const above: string[] = [];
  let j = from;
  for (; j >= 0 && above.length < most; j--) {
    const t = rows[j].trim();
    if (!t) {
      if (above.length) break;
      continue;
    }
    if (above.length && lines && GUTTER.test(lines[j])) break;
    above.unshift(t);
  }
  return [above.join(" "), j];
}

/** Whether the next row up that isn't a label's wrap or a rule is choice
 *  number `want`. */
function choiceAbove(lines: string[], rows: string[], from: number, want: string): boolean {
  for (let j = from - 1; j >= 0 && from - j <= 6; j--) {
    const m = rows[j].match(CHOICE);
    if (m) return m[2] === want;
    if (!rows[j].trim() && !RULE.test(lines[j])) return false;
  }
  return false;
}

/** A question an agent put to you, Claude Code's AskUserQuestion: a note
 *  under each choice, then a line for your own answer, then "Chat about
 *  this". With several questions a digit answers and moves to the next tab;
 *  with boxes a digit ticks one and Tab moves on, so that's a choice too. */
function putToYou(prompt: string, panel: string[] | undefined, choices: Choice[], under: string[][]): Question | null {
  const own = choices.length - 2;
  // On your own line, digits would land in your answer, not pick a choice.
  if (own < 0 || choices[own].selected) return null;
  const { last, detail } = steps(panel);
  const boxes = choices.some((c) => BOX.test(c.label));
  // "Next", or "Submit" on the last question, is under the boxes.
  const onward = boxes ? under[own].pop()?.replace(MARK, "") : undefined;
  const asked = choices.map((c, n) => {
    const box = c.label.match(BOX);
    const note = under[n].join(" ");
    return {
      ...c,
      label: box ? box[2] : c.label,
      ...(note ? { note } : {}),
      ...(box ? { checked: box[1] !== " " } : {}),
      ...(n === choices.length - 1 ? {} : !last || boxes || n === own ? { stays: true } : {}),
      ...(n === own ? { typed: true } : {}),
    };
  });
  if (boxes) asked.splice(-1, 0, { key: "next", label: onward || "Next", selected: false, keys: ["\t"], stays: true });
  return detail.length ? { prompt, detail, choices: asked } : { prompt, choices: asked };
}

/** What a form's tabs say: whether this is its only question, and the panel
 *  rows to show. A lone tab is drawn too, so with no tabs on screen they may
 *  have scrolled off, and more steps may follow. */
function steps(panel: string[] | undefined): { last: boolean; detail: string[] } {
  const tabs = panel && TABS.test(panel[0]) ? panel[0] : null;
  const last = !!tabs && (tabs.match(/[☐☒]/g) ?? []).length === 1;
  // The tabs say how far along you are, which one question doesn't need.
  const shown = last ? panel!.slice(1) : (panel ?? []);
  return { last, detail: shown.filter((t, n, all) => t || (n && n < all.length - 1)) };
}

/** A question whose choices each have a preview, drawn in a box beside them.
 *  There's no line for your own answer and "Chat about this" has no number.
 *  A digit only moves the mark here, so Enter has to follow it, and ↓ from
 *  the last choice reaches the chat row. On the chat row a digit does
 *  nothing, so ↑ comes first. */
function previewed(screen: string[]): Question | null {
  const lines = upToText(screen);
  const rows = lines.map((l) => l.replace(EDGE, ""));
  // The box, and the notes row under it, drawn to the right of the choices.
  const beside = (l: string) => l.replace(BOXED, "").replace(NOTES, "").trim();
  let chat = rows.length - 1;
  while (chat >= 0 && rows.length - chat <= 6 && !CHAT_ROW.test(rows[chat].trim())) chat--;
  if (chat < 0 || !CHAT_ROW.test(rows[chat].trim())) return null;
  let first = chat - 1;
  while (first >= 0 && chat - first < 40 && beside(lines[first]).match(CHOICE)?.[2] !== "1") first--;
  if (first < 0 || chat - first >= 40) return null;
  // With the notes line open its hint is gone, and digits would land in the
  // note.
  if (!lines.slice(first, chat).some((l) => l.includes(NOTES_HINT))) return null;
  const choices: Choice[] = [];
  for (let i = first; i < chat; i++) {
    const t = beside(lines[i]);
    const m = t.match(CHOICE);
    if (m) choices.push({ key: m[2], label: m[3].trim(), selected: !!m[1], keys: [m[2], "\r"] });
    else if (t && !RULE.test(lines[i])) choices[choices.length - 1].label += ` ${t}`;
    else if (!BOXED.test(lines[i])) break;
  }
  if (!choices.every((c, n) => Number(c.key) === n + 1)) return null;
  const [prompt, j] = textAbove(rows, first - 1, 8);
  const { last, detail } = steps(panelAbove(lines, rows, j, true));
  // With the mark on the chat row, the last choice keeps a mark of its own.
  const onChat = rows[chat].trim() !== CHAT;
  const asked: Choice[] = [
    ...choices.map((c) => ({
      ...c,
      selected: c.selected && !onChat,
      ...(onChat ? { keys: ["\x1b[A", ...c.keys!] } : {}),
      ...(last ? {} : { stays: true }),
    })),
    {
      key: "chat",
      label: CHAT,
      selected: onChat,
      keys: onChat ? ["\r"] : [choices[choices.length - 1].key, "\x1b[B", "\r"],
    },
  ];
  return detail.length ? { prompt, detail, choices: asked } : { prompt, choices: asked };
}

/** A mark before one of several short choices spaced apart on one row, as
 *  an MCP server's "❯ Accept    Decline" draws. The mark takes two of the
 *  spaces between choices, so a marked later choice sits two spaces after
 *  the one before it: "Accept  ❯ Decline". */
const ROW = /^(?:[❯›▶]\s*)?\S+(?: \S+){0,3}(?:(?:\s{3,}|\s{2,}(?=[❯›▶]))(?:[❯›▶]\s*)?\S+(?: \S+){0,3})+$/;
const MARK = /^[❯›▶]\s*/;
const GAP = /\s{3,}|\s{2,}(?=[❯›▶])/;
/** A field's row in an MCP server's form: "Run it*:   not set". */
const FIELD = /^\S[^:]*:(?:\s|$)/;
const ASKS = /^MCP server .+ requests your input$/;

/** Choices drawn side by side on one row, under the question: Claude Code's
 *  MCP input prompt. ← and → move the mark along the row, Enter picks. When
 *  the server asks for fields too, they sit above the row, and the mark may
 *  be on one of them instead: ↓ steps through the fields to the choices. */
function inRow(screen: string[]): Question | null {
  const lines = upToText(screen);
  const rows = lines.map((l) => l.replace(EDGE, ""));
  let end = rows.length - 1;
  let skipped = 0;
  while (end >= 0 && !ROW.test(rows[end]) && skipped < 6) {
    end--;
    skipped++;
  }
  if (end < 0 || !ROW.test(rows[end])) return null;
  const parts = rows[end].trim().split(GAP);
  const marks = parts.filter((p) => MARK.test(p)).length;
  if (marks > 1) return null;
  const form = formAbove(lines, rows, end);
  let choices: Choice[];
  if (marks) {
    const at = parts.findIndex((p) => MARK.test(p));
    choices = parts.map((p, n) => {
      const step = n > at ? "\x1b[C" : "\x1b[D";
      return {
        key: String(n + 1),
        label: p.replace(MARK, ""),
        selected: n === at,
        keys: [...Array<string>(Math.abs(n - at)).fill(step), "\r"],
      };
    });
  } else {
    // No choice marked: the mark must be on a field, and ↓ past the fields
    // under it reaches the first choice, then the next.
    if (form.at < 0) return null;
    const down = form.fields.length - form.at;
    choices = parts.map((p, n) => ({
      key: String(n + 1),
      label: p,
      selected: false,
      keys: [...Array<string>(down + n).fill("\x1b[B"), "\r"],
    }));
  }
  // Under Claude Code's "MCP server “x” requests your input", the whole
  // message is the question, however many paragraphs it runs to.
  let from = form.top;
  while (from >= 0 && form.top - from <= 20 && !ASKS.test(rows[from].trim())) from--;
  if (from >= 0 && ASKS.test(rows[from].trim())) {
    const prompt = rows.slice(from + 1, form.top + 1).map((r) => r.trim()).filter(Boolean).join(" ");
    const detail = [rows[from].trim(), ...(form.fields.length ? ["", ...form.fields] : [])];
    return { prompt, detail, choices };
  }
  const above: string[] = [];
  let j = form.top;
  for (; j >= 0 && above.length < 6; j--) {
    const t = rows[j].trim();
    if (!t) {
      if (above.length) break;
      continue;
    }
    above.unshift(t);
  }
  const title: string[] = [];
  for (; j >= 0 && title.length < 2; j--) {
    const t = rows[j].trim();
    if (!t || RULE.test(lines[j])) {
      if (title.length || RULE.test(lines[j])) break;
      continue;
    }
    title.unshift(t);
  }
  // The fields and what they're set to, so you can see what Accept sends.
  const detail = [...title, ...(form.fields.length ? ["", ...form.fields] : [])];
  return detail.length ? { prompt: above.join(" "), detail, choices } : { prompt: above.join(" "), choices };
}

/** The fields of an MCP server's form, above its row of choices at `end`:
 *  rows that start where the choices do (a field's description or error is
 *  indented further, the server's message less). `at` is the field the mark
 *  is on, or -1, and `top` the row above the first field. */
function formAbove(lines: string[], rows: string[], end: number): { fields: string[]; at: number; top: number } {
  const col = (l: string) => {
    const raw = l.replace(/^[│┃|]/, "");
    const m = raw.match(/^(\s*)([❯›▶]\s*)?/)!;
    return m[0].length;
  };
  const at = col(lines[end]);
  const fields: string[] = [];
  let mark = -1;
  let top = end - 1;
  for (let j = end - 1; j >= 0 && end - j <= 30; j--) {
    const t = rows[j].trim();
    if (!t) continue;
    const c = col(lines[j]);
    if (c > at) continue;
    const label = t.replace(MARK, "");
    if (c < at || !FIELD.test(label)) break;
    fields.unshift(label.replace(/:\s+/, ": "));
    if (MARK.test(t)) mark = fields.length;
    top = j - 1;
  }
  if (!fields.length) return { fields, at: -1, top: end - 1 };
  // `mark` counted from the bottom while walking up.
  return { fields, at: mark < 0 ? -1 : fields.length - mark, top };
}

/** The footer under a picker whose rows have no numbers. */
const CONFIRM = /^Enter to (?:confirm|select)\b/i;

/** Choices stacked one per row with no numbers, the current one marked, and
 *  "Enter to confirm" under them, as Claude Code asks whether to trust a
 *  folder before it starts: "❯ No, exit" over "Yes, I trust this folder".
 *  The footer must be there, since Claude Code's own input line is a
 *  marked row too. Each is reached by arrow keys from the mark, then Enter. */
function stacked(screen: string[]): Question | null {
  const lines = upToText(screen);
  const rows = lines.map((l) => l.replace(EDGE, ""));
  let foot = rows.length - 1;
  while (foot >= 0 && !rows[foot].trim()) foot--;
  if (foot < 0 || !CONFIRM.test(rows[foot].trim())) return null;
  let end = foot - 1;
  while (end >= 0 && !rows[end].trim()) end--;
  let start = end;
  while (start > 0 && rows[start - 1].trim()) start--;
  if (start < 0 || end - start < 1) return null;
  const block = rows.slice(start, end + 1);
  const at = block.findIndex((r) => MARK.test(r.trim()));
  if (at < 0 || block.filter((r) => MARK.test(r.trim())).length !== 1) return null;
  // Every row's label starts where the marked row's does.
  const raw = lines.slice(start, end + 1).map((l) => l.replace(/^[│┃|]/, ""));
  const col = raw[at].search(/[^\s❯›▶]/);
  if (!raw.every((r, n) => n === at || r.search(/\S/) === col)) return null;
  const choices: Choice[] = block.map((r, n) => {
    const step = n > at ? "\x1b[B" : "\x1b[A";
    return {
      key: String(n + 1),
      label: r.trim().replace(MARK, ""),
      selected: n === at,
      keys: [...Array<string>(Math.abs(n - at)).fill(step), "\r"],
    };
  });
  // The question is the nearest paragraph above with a "?" in it, past a
  // link or two ("Security guide") that sits between it and the choices.
  let prompt = "";
  let j = start - 1;
  for (let tries = 0; tries < 4 && j >= 0; tries++) {
    const [text, k] = textAbove(rows, j, 4);
    if (!text) break;
    if (!prompt || text.includes("?")) prompt = text;
    if (text.includes("?")) break;
    j = k;
  }
  return { prompt, choices };
}

/** The panel rows above the prompt, up to the rule or box top the panel
 *  starts under. Without one close by, the rows above are the agent's
 *  prose, not part of the question, so there's no detail. Unless the prompt
 *  is drawn as a panel too tall for the screen: then they're what's left of
 *  it, and it says so. */
function panelAbove(lines: string[], rows: string[], from: number, asked = false): string[] | undefined {
  const out: string[] = [];
  let k = from;
  while (k >= 0 && !rows[k].trim() && !DASHES.test(lines[k])) k--;
  const framed = (k >= 0 && DASHES.test(lines[k])) || isTall(upToText(lines));
  for (let j = from; j >= 0 && (framed || from - j < 40); j--) {
    // In a short terminal the rule above an agent's question scrolls off
    // first, and its tabs are the top of the panel.
    const tabs = asked && TABS.test(rows[j].trim());
    if (tabs) out.unshift(rows[j].trim());
    if (tabs || RULE.test(lines[j])) {
      const kept = tidy(out).map((t) => (TABS.test(t) ? t.replace(/^←\s*|\s*→$/g, "") : t));
      return kept.length ? kept : undefined;
    }
    out.unshift(DASHES.test(lines[j]) ? "" : (GUTTER.exec(lines[j])?.[1] ?? rows[j].trim()));
  }
  return framed && out.some(Boolean) ? [CUT, ...tidy(out)] : undefined;
}

/** Rows without the blank ones round them: one between paragraphs is enough. */
function tidy(rows: string[]): string[] {
  const kept = rows.filter((t, n) => t || rows[n - 1]);
  while (kept.length && !kept[0]) kept.shift();
  while (kept.length && !kept[kept.length - 1]) kept.pop();
  return kept;
}

/** Whether the screen's bottom rows hold a picker this module couldn't
 *  read: typing a reply there would have Enter pick its current row. */
export function looksLikePicker(lines: string[]): boolean {
  // Not a bare ❯ or ›: Claude Code and Codex draw their ordinary input line
  // with one. A marked numbered row, or two numbered rows, is a menu — or
  // a numbered list, where sending you to the terminal is the safe miss.
  // Choices on one row, like an MCP server's "❯ Accept    Decline", count
  // too: a mark on one of several words spaced apart.
  if (claudeAsk(lines) !== undefined) return true;
  const rows = upToText(lines).slice(-10).map((l) => l.replace(EDGE, ""));
  return (
    rows.some((l) => /^[❯›▶>]\s*\d{1,2}[.)]\s/.test(l)) ||
    rows.filter((l) => /^\d{1,2}[.)]\s/.test(l)).length >= 2 ||
    rows.some((l) => /^[❯›▶]\s*\S+(?: \S+)?\s{3,}\S/.test(l) || /\S\s{2,}[❯›▶]\s*\S/.test(l)) ||
    rows.some((l) => CHAT_ROW.test(l.trim()))
  );
}

/** The screen's last few meaningful rows, for a preview. */
export function lastRows(lines: string[], n: number): string[] {
  return lines
    .map((l) => l.replace(EDGE, "").trimEnd())
    .filter((l) => l.trim())
    .slice(-n);
}

/** The project a permission prompt says a thread is leaving: the guard's
 *  ask (scope_guard.rs) reads "Observatory: Leaving <project>: …", wrapped
 *  over the panel's rows however the screen is wide. */
export function leavingProject(q: Pick<Question, "prompt" | "detail">): string | null {
  const text = [...(q.detail ?? []), q.prompt].join(" ").replace(/\s+/g, " ");
  return /Observatory: Leaving (.+?): /.exec(text)?.[1] ?? null;
}
