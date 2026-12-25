// The parts a reply can carry besides prose: a comparison, a checklist, a
// chart, pictures with captions, a form, buttons for a next step. Each is a fenced block that reads
// as plain text where nothing draws it (docs/INTELLIGENT-UI.md). One that
// isn't written right, or that this version doesn't know, is given back as
// that text. Shared with the phone, and kept free of the app so its tests
// run under plain Node.
import { textCache } from "./textCache.ts";
import { readChart, type Chart } from "./blockChart.ts";
import { readForm, type Form } from "./blockForm.ts";
import { readDo, type Do } from "./blockDo.ts";
import { oneLine, seen } from "./blockText.ts";

export interface CompareOption {
  /** Its letter, when every option has one: the same option of a decision. */
  letter: string | null;
  name: string;
  /** The one the reply suggests. */
  pick: boolean;
  /** One value per trait, in the traits' order; "" where it says nothing. */
  values: string[];
}
export interface Compare {
  kind: "compare";
  title: string;
  /** The decision under Needs you that it's about: "2. Which database?". */
  ask: number | null;
  traits: string[];
  options: CompareOption[];
}
export interface CheckItem {
  state: "done" | "open" | "skipped";
  text: string;
}
export interface Checklist {
  kind: "checklist";
  title: string;
  items: CheckItem[];
}
export interface Shot {
  caption: string;
  path: string;
}
export interface Shots {
  kind: "shots";
  title: string;
  shots: Shot[];
}
export type Block = Compare | Checklist | Chart | Shots | Form | Do;

/** Markdown as it was written, or a block with its own text (`raw`), which
 *  what you do to it is kept by. */
export type Part = { md: string } | { block: Block; raw: string };

/** A line that opens a fence: its indent, its marks and what it says after
 *  them. One of backticks with more after them is `code` in a line. */
export function fenceAt(line: string): { indent: string; mark: string; info: string } | null {
  const m = /^(\s*)(`{3,}|~{3,})([^]*)$/.exec(line);
  return !m || (m[2][0] === "`" && m[3].includes("`")) ? null : { indent: m[1], mark: m[2], info: m[3].trim() };
}
/** Whether `line` closes a fence `mark` opened: the same mark, as long or longer. */
export function shuts(line: string, mark: string): boolean {
  const l = line.trim();
  return l.length >= mark.length && l === mark[0].repeat(l.length);
}

/** `text` as prose and blocks, in order. Cached: treat it as read-only. */
export const partsOf = textCache(split);

function split(text: string): Part[] {
  if (!text.includes("obs-")) return [{ md: text }];
  const out: Part[] = [];
  let md: string[] = [];
  const flush = () => {
    const t = md.join("\n");
    if (t.trim()) out.push({ md: t.replace(/^(?:[ \t]*\n)+/, "").trimEnd() });
    md = [];
  };
  // Two forms of one name couldn't be told apart in what you send.
  const named = new Set<string>();
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const add = (from: number, to: number) => {
    for (let i = from; i <= to && i < lines.length; i++) md.push(lines[i]);
  };
  for (let i = 0; i < lines.length; i++) {
    const open = fenceAt(lines[i]);
    if (!open || open.indent.length > 3) {
      md.push(lines[i]);
      continue;
    }
    const { indent, mark, info } = open;
    let end = i + 1;
    while (end < lines.length && !shuts(lines[end], mark)) end++;
    const closed = end < lines.length;
    if (!/^obs-/i.test(info) || !closed) {
      add(i, end);
      i = end;
      continue;
    }
    const inner = lines.slice(i + 1, end).map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l.trimStart()));
    const [lang] = info.split(/\s/, 1);
    const block = readBlock(lang.slice(4).toLowerCase(), inner, info.slice(lang.length).trim());
    const name = block?.kind === "form" ? `form ${block.title}` : "";
    if (block && !named.has(name)) {
      if (name) named.add(name);
      flush();
      out.push({ block, raw: inner.join("\n") });
      // Its text, without a language nothing knows.
    } else {
      md.push(indent + mark);
      add(i + 1, end);
    }
    i = end;
  }
  flush();
  return out;
}

const MOST_LINE = 1000;

/** One block from the lines between its fences, or null when it isn't
 *  written as `docs/INTELLIGENT-UI.md` says. */
export function readBlock(name: string, lines: string[], how = ""): Block | null {
  if (lines.length > 400 || lines.some((l) => l.length > MOST_LINE)) return null;
  const said = lines.map((l) => seen(l.replace(/\t/g, "  ")).trimEnd()).filter((l) => l.trim());
  if (!said.length || said.length > 200) return null;
  switch (name) {
    case "compare":
      return readCompare(said);
    case "checklist":
      return readChecklist(said);
    case "chart":
      return readChart(said, how);
    case "shots":
      return readShots(said);
    case "form":
      return readForm(said);
    case "do":
      return readDo(said);
    default:
      return null;
  }
}

const inset = (l: string) => /^\s/.test(l);
/** A title without the bold or heading marks a reply may put on it. */
const plain = (l: string) => oneLine(l).replace(/^#{1,6}\s+/, "").replace(/^(\*\*|__)(.+)\1$/, "$2");
const SUGGESTED = /(?:★|\((?:recommended|suggested|my pick)\))$/iu;

function readCompare(lines: string[]): Compare | null {
  let title = "";
  let at = 0;
  if (!inset(lines[0]) && lines[1] && !inset(lines[1])) title = plain(lines[at++]);
  const heads: { head: string; said: Map<string, string> }[] = [];
  const traits: string[] = [];
  for (const line of lines.slice(at)) {
    if (!inset(line)) {
      heads.push({ head: plain(line.replace(/^[-*]\s+/, "")), said: new Map() });
      continue;
    }
    const m = /^\s+(?:[-*]\s+)?([^:]{1,60}):\s+(\S.*)$/.exec(line);
    const on = heads[heads.length - 1];
    if (!m || !on || on.said.has(m[1].trim())) return null;
    const trait = m[1].trim();
    if (!traits.includes(trait)) traits.push(trait);
    on.said.set(trait, m[2].trim());
  }
  if (heads.length < 2 || heads.length > 4 || traits.length > 20 || heads.some((h) => !h.said.size)) return null;
  const lettered = heads.map((h) => /^([A-Z])[.):]?\s+(\S.*)$/.exec(h.head));
  const letters = lettered.every((m, i) => m?.[1] === String.fromCharCode(65 + i));
  const options = heads.map((h, i) => {
    const name = (letters ? lettered[i]![2] : h.head).trimEnd();
    return {
      letter: letters ? lettered[i]![1] : null,
      name: plain(name.replace(SUGGESTED, "")),
      pick: SUGGESTED.test(name),
      values: traits.map((t) => h.said.get(t) ?? ""),
    };
  });
  if (options.some((o) => !o.name) || new Set(options.map((o) => named(o.name))).size < options.length || options.filter((o) => o.pick).length > 1) return null;
  const about = /^(\d{1,2})[.)]\s+(\S.*)$/.exec(title);
  return { kind: "compare", title: about ? about[2] : title, ask: about ? Number(about[1]) : null, traits, options };
}

const ITEM = /^\s*(?:[-*]\s+)?\[([ xX✓✔-])\]\s+(\S.*)$/u;

function readChecklist(lines: string[]): Checklist | null {
  const title = ITEM.test(lines[0]) ? "" : plain(lines[0]);
  const items: CheckItem[] = [];
  for (const line of title ? lines.slice(1) : lines) {
    const m = ITEM.exec(line);
    // More about the item above it, indented under it.
    if (!m && inset(line) && items.length) items[items.length - 1].text += ` ${oneLine(line)}`;
    else if (!m) return null;
    else items.push({ state: m[1] === " " ? "open" : m[1] === "-" ? "skipped" : "done", text: oneLine(m[2]) });
  }
  // Two alike couldn't be told apart in what you send back.
  if (!items.length || items.length > 50 || new Set(items.map((i) => i.text)).size < items.length) return null;
  return { kind: "checklist", title, items };
}

/** A picture on disk: absolute, from home, or relative to the checkout.
 *  Never an address on the web, which would be fetched by drawing it. */
const PATH = /^(?!\/\/)(?![a-z][a-z0-9+.-]*:)[^\0]+\.(?:png|jpe?g|gif|webp|svg|avif)$/i;

function readShots(lines: string[]): Shots | null {
  const shots: Shot[] = [];
  let title = "";
  for (const [i, line] of lines.entries()) {
    const l = line.trim().replace(/^[-*]\s+/, "");
    const m = /^(?:(.{1,120}?):\s+)?(`?)((?:~|\.{1,2})?\/.+|[^\s/:`]+\/.+)\2$/.exec(l);
    if (m && PATH.test(m[3])) shots.push({ caption: (m[1] ?? "").trim(), path: m[3] });
    else if (i === 0 && !PATH.test(l)) title = plain(l);
    else return null;
  }
  if (!shots.length || shots.length > 12 || new Set(shots.map((s) => s.path)).size < shots.length) return null;
  return { kind: "shots", title, shots };
}

/** A name to compare by: its marks and capitals off, its symbols kept, as
 *  "C#" isn't "C++". */
const named = (s: string) => oneLine(s.replace(/\*\*|__|`/g, "")).toLowerCase();
/** The same words, or the same and then more about it: "Postgres" and
 *  "Postgres, for two writers", but not "Ship" and "Ship without tests". */
const sameThing = (a: string, b: string) => {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return !!short && long.startsWith(short) && (long === short || /^(?:,| [—–] | \()/.test(long.slice(short.length)));
};

/** The traits on which the options say the same thing. */
export const alike = (c: Compare): boolean[] => c.traits.map((_, i) => c.options.every((o) => o.values[i].toLowerCase() === c.options[0].values[i].toLowerCase()));

/** Whether picking a column of `c` answers `ask`: it says it's about that
 *  decision, and each letter names the same thing in both, and nothing else
 *  there. A comparison lettered another way round, or whose column leaves out
 *  half of what the option says, would send the wrong answer. */
export function answersAsk(c: Compare, ask: { n: number; superseded?: boolean; options: readonly { letter: string; label: string }[] } | undefined): boolean {
  if (!ask || ask.superseded || c.ask !== ask.n || c.options.length > ask.options.length) return false;
  return c.options.every((o) => {
    const same = ask.options.filter((x) => sameThing(named(o.name), named(x.label)));
    return same.length === 1 && same[0].letter === o.letter;
  });
}

/** Every picture a reply's `shots` blocks show, in order. */
export const shotsIn = (text: string): string[] => partsOf(text).flatMap((p) => ("block" in p && p.block.kind === "shots" ? p.block.shots.map((s) => s.path) : []));

/** `text` without its `shots` blocks, whose pictures are drawn in them. */
export const withoutShots = (text: string): string =>
  partsOf(text)
    .flatMap((p) => ("md" in p ? [p.md] : p.block.kind === "shots" ? [] : [p.raw]))
    .join("\n\n");

const FORM_FENCE = /^ {0,3}(?:`{3,}|~{3,})[ \t]*obs-form\b/im;
/** Whether it has a form to fill in. */
export const asksForm = (text: string): boolean => FORM_FENCE.test(text) && partsOf(text).some((p) => "block" in p && p.block.kind === "form");

/** `text` without its forms, and each form as a fenced block of its own. */
export function withFormsApart(text: string): { rest: string; forms: string[] } {
  if (!FORM_FENCE.test(text)) return { rest: text, forms: [] };
  const rest: string[] = [];
  const forms: string[] = [];
  for (const p of partsOf(text)) {
    if ("md" in p) rest.push(p.md);
    else {
      const mark = "`".repeat(Math.max(2, ...[...p.raw.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
      const how = p.block.kind === "chart" ? ` ${p.block.as}` : "";
      (p.block.kind === "form" ? forms : rest).push(`${mark}obs-${p.block.kind}${how}\n${p.raw}\n${mark}`);
    }
  }
  return { rest: rest.join("\n\n"), forms };
}

/** `text` with its blocks as bare text, for a one-line summary of it. */
export const withoutFences = (text: string): string =>
  text.includes("obs-") ? partsOf(text).map((p) => ("md" in p ? p.md : p.raw)).join("\n") : text;
