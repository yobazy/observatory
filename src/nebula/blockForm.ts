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

/** What Send says, a line a field, so it reads as well in the terminal. */
export function formText(f: Form, values: Values): string {
  const said = f.fields.map((x) => {
    const v = oneLine(seen(valueOf(x, values)));
    return `- ${x.label}: ${v ? `${v}${x.kind === "text" && x.unit ? ` ${x.unit}` : ""}` : BLANK}`;
  });
  return [formHead(f), ...said].join("\n");
}

/** What a message answered the form with, or null when it didn't. */
export function formSaid(f: Form, message: string | null | undefined): Values | null {
  const lines = (message ?? "").split("\n");
  const at = lines.indexOf(formHead(f));
  if (at < 0) return null;
  const out: [string, string][] = [];
  for (const [i, x] of f.fields.entries()) {
    const start = `- ${x.label}: `;
    const line = lines[at + 1 + i] ?? "";
    if (!line.startsWith(start)) return null;
    const v = line.slice(start.length);
    const unit = x.kind === "text" && x.unit ? ` ${x.unit}` : "";
    out.push([x.label, v === BLANK ? "" : unit && v.endsWith(unit) ? v.slice(0, -unit.length) : v]);
  }
  return Object.fromEntries(out);
}

const listHead = (title: string) => (title ? `I've done these from “${title}”:` : "I've done these:");

/** What a checklist's ticks say. */
export const ticksText = (title: string, ticked: string[]): string => [listHead(title), ...ticked.map((t) => `- ${t}`)].join("\n");

/** Which of `items` a message said were done. */
export function ticksSaid(title: string, items: string[], message: string | null | undefined): string[] {
  const lines = (message ?? "").split("\n");
  const at = lines.indexOf(listHead(title));
  if (at < 0) return [];
  const said: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (!l.startsWith("- ")) break;
    said.push(l.slice(2));
  }
  return items.filter((t) => said.includes(t));
}
