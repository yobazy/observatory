// A reply's form (replyBlocks.ts): short fields to fill in or choose from,
// answered in one message; and the message a checklist's ticks send. Pure.
import { oneLine, seen } from "./blockText.ts";

export type Field =
  | { label: string; kind: "text"; start: string; unit: string }
  | { label: string; kind: "choice"; start: string; options: string[] };
export interface Form {
  kind: "form";
  title: string;
  fields: Field[];
}
/** What you've put in, by the field's label. Labels are an agent's words, so
 *  read it with `put`: "constructor" is one like any other. */
export type Values = Record<string, string>;
export const put = (values: Values, label: string): string | undefined => (Object.hasOwn(values, label) ? values[label] : undefined);

const MOST_FIELDS = 10;

/** "Due in: [30] days" is a box, "Currency: (USD) | EUR | GBP" a choice, the
 *  one in brackets being where it starts. */
function readField(line: string): Field | null {
  const m = /^\s*(?:[-*]\s+)?([^:[\]|]{1,80}):\s+(\S.*)$/.exec(line);
  if (!m) return null;
  const label = oneLine(m[1]);
  const box = /^\[([^\]]*)\]\s*([^[\]|]{0,24})$/.exec(m[2]);
  if (box) return { label, kind: "text", start: /^[_\s]*$/.test(box[1]) ? "" : oneLine(box[1]), unit: oneLine(box[2]) };
  const parts = m[2].split("|").map(oneLine);
  if (parts.length < 2 || parts.length > 8) return null;
  const starts = parts.map((p) => /^\((.+)\)$/.exec(p)?.[1].trim() ?? null);
  const options = parts.map((p, i) => starts[i] ?? p);
  if (options.some((o) => !o) || new Set(options).size < options.length || starts.filter((s) => s !== null).length > 1) return null;
  return { label, kind: "choice", start: starts.find((s) => s !== null) ?? "", options };
}

export function readForm(lines: string[]): Form | null {
  const first = readField(lines[0]);
  const title = first ? "" : oneLine(lines[0]).replace(/^(\*\*|__)(.+)\1$/, "$2");
  const fields = (first ? lines : lines.slice(1)).map(readField);
  if (!fields.length || fields.length > MOST_FIELDS || fields.some((f) => !f)) return null;
  const all = fields as Field[];
  return new Set(all.map((f) => f.label)).size < all.length ? null : { kind: "form", title, fields: all };
}

/** What each field holds now: what you put in, else what it starts with. */
export const valueOf = (f: Field, values: Values): string => put(values, f.label) ?? f.start;

const formHead = (f: Form) => (f.title ? `My answers to “${f.title}”:` : "My answers:");
const BLANK = "(left blank)";

/** What a form or list says in a message: a line that says which it is, then
 *  a line an answer. `starts` are how its lines open, whatever they say. */
export interface Said {
  name: string;
  head: string;
  lines: string[];
  starts: string[];
}
export const joined = (all: readonly Said[]): string => all.map((b) => [b.head, ...b.lines].join("\n")).join("\n\n");

/** What Send says, a line a field, so it reads as well in the terminal. */
export function formAnswers(f: Form, values: Values): Said {
  const starts = f.fields.map((x) => `- ${x.label}: `);
  const lines = f.fields.map((x, i) => {
    const v = oneLine(seen(valueOf(x, values)));
    return `${starts[i]}${v ? `${v}${x.kind === "text" && x.unit ? ` ${x.unit}` : ""}` : BLANK}`;
  });
  return { name: f.title || "Your answers", head: formHead(f), lines, starts };
}
export const formText = (f: Form, values: Values): string => joined([formAnswers(f, values)]);

/** The line of `lines` that ends in `head`: you may have typed before it. */
const headAt = (lines: string[], head: string, from = 0) => lines.findIndex((l, i) => i >= from && l.trimEnd().endsWith(head));

/** `text` with `b` at its end, or in the place of what it said there before.
 *  Only its own lines change: what you typed round them stays. */
export function withSaid(text: string, b: Said): string {
  const lines = text.split("\n");
  const at = headAt(lines, b.head);
  if (at < 0) return !b.lines.length ? text : text.trim() ? `${text.trimEnd()}\n\n${joined([b])}` : joined([b]);
  // To the paragraph's end: a line of yours may stand between two of its.
  let end = at + 1;
  while (end < lines.length && lines[end].trim()) end++;
  const yours = lines.slice(at + 1, end).filter((l) => !b.starts.some((s) => `${l} `.startsWith(s)));
  const before = lines[at].trimEnd().slice(0, -b.head.length);
  const now = b.lines.length ? [before + b.head, ...b.lines] : before.trim() ? [before] : [];
  const out = [...lines.slice(0, at), ...now, ...yours, ...lines.slice(end)].join("\n");
  return now.length ? out : out.replace(/\n{3,}/g, "\n\n").trim();
}

/** What a message answered the form with, or null when it didn't. */
export function formSaid(f: Form, message: string | null | undefined): Values | null {
  const lines = (message ?? "").split("\n");
  const at = headAt(lines, formHead(f));
  if (at < 0) return null;
  const out: [string, string][] = [];
  let i = at;
  for (const x of f.fields) {
    const start = `- ${x.label}: `;
    // Past a line you typed between two of them, not past the paragraph.
    do i++;
    while (lines[i]?.trim() && !lines[i].startsWith(start));
    const line = lines[i] ?? "";
    if (!line.startsWith(start)) return null;
    const v = line.slice(start.length).trim();
    const unit = x.kind === "text" && x.unit ? ` ${x.unit}` : "";
    out.push([x.label, v === BLANK ? "" : unit && v.endsWith(unit) ? v.slice(0, -unit.length) : v]);
  }
  return Object.fromEntries(out);
}

const listHead = (title: string) => (title ? `I've done these from “${title}”:` : "I've done these:");

/** What a checklist's ticks say; `open` is all there was to tick. */
export const ticksDone = (title: string, ticked: string[], open: string[]): Said => ({
  name: title || "Your ticks",
  head: listHead(title),
  lines: ticked.map((t) => `- ${t}`),
  starts: open.map((t) => `- ${t} `),
});
export const ticksText = (title: string, ticked: string[]): string => joined([ticksDone(title, ticked, ticked)]);

/** Which of `items` a message said were done. Two lists may share a name, so
 *  every place that opens this way counts. */
export function ticksSaid(title: string, items: string[], message: string | null | undefined): string[] {
  const lines = (message ?? "").split("\n");
  const said = new Set<string>();
  for (let at = headAt(lines, listHead(title)); at >= 0; at = headAt(lines, listHead(title), at + 1))
    for (let i = at + 1; i < lines.length && lines[i].startsWith("- "); i++) said.add(lines[i].slice(2).trim());
  return items.filter((t) => said.has(t));
}
