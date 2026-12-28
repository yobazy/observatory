// The markdown an agent writes, read into blocks and runs of styled text for
// the transcript to draw with native Text: headings, paragraphs, lists,
// quotes, rules, fenced code and tables. Only what
// replies use; nothing is ever run as HTML. Pure, so its tests run under Node.

export type Span = { text: string; bold?: boolean; italic?: boolean; code?: boolean; strike?: boolean; href?: string };

export type Block =
  | { kind: "heading"; level: number; spans: Span[] }
  | { kind: "para"; spans: Span[] }
  | { kind: "item"; depth: number; marker: string; spans: Span[]; checked?: boolean }
  | { kind: "quote"; spans: Span[] }
  | { kind: "code"; lang: string; text: string }
  /** `right`: the columns lined up on the right. */
  | { kind: "table"; head: Span[][]; rows: Span[][][]; right: boolean[] }
  | { kind: "rule" };

const FENCE = /^\s*(```+|~~~+)\s*([\w+-]*)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;

export function parseBlocks(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: "para", spans: parseInline(para.join("\n")) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const close = fence[1];
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(close); i++) body.push(lines[i]);
      out.push({ kind: "code", lang: fence[2] ?? "", text: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (TABLE_ROW.test(line)) {
      flush();
      const rows: string[] = [];
      for (; i < lines.length && TABLE_ROW.test(lines[i]); i++) rows.push(lines[i].trim());
      i--;
      out.push(readTable(rows));
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      flush();
      out.push({ kind: "heading", level: h[1].length, spans: parseInline(h[2]) });
      continue;
    }
    if (RULE.test(line)) {
      flush();
      out.push({ kind: "rule" });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      flush();
      const depth = Math.floor(item[1].replace(/\t/g, "  ").length / 2);
      const marker = /\d/.test(item[2]) ? item[2].replace(")", ".") : "•";
      const checked = item[3] === undefined ? undefined : item[3] !== " ";
      out.push({ kind: "item", depth, marker, spans: parseInline(item[4]), ...(checked === undefined ? {} : { checked }) });
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const quoted: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) quoted.push(lines[i].replace(/^\s*>\s?/, ""));
      i--;
      out.push({ kind: "quote", spans: parseInline(quoted.join("\n")) });
      continue;
    }
    // A line under a list item, indented, continues it.
    const prev = out[out.length - 1];
    if (!para.length && prev?.kind === "item" && /^\s{2,}\S/.test(line)) {
      prev.spans.push({ text: " " }, ...parseInline(line.trim()));
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

/** A table's rows as cells: the first is its head when a divider follows it. */
function readTable(rows: string[]): Block {
  const cells = rows.map((r) =>
    r
      .replace(/^\||\|$/g, "")
      // A `|` inside a cell is written `\|`.
      .split(/(?<!\\)\|/)
      .map((c) => c.trim().replace(/\\\|/g, "|")),
  );
  const at = cells.findIndex((row) => row.every((c) => /^:?-+:?$/.test(c)));
  const spans = (row: string[]) => row.map((c) => parseInline(c));
  return {
    kind: "table",
    head: at > 0 ? spans(cells[at - 1]) : [],
    rows: cells.filter((_, i) => i !== at && !(at > 0 && i === at - 1)).map(spans),
    right: at < 0 ? [] : cells[at].map((c) => /^-+:$/.test(c)),
  };
}

const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|(?<![\w*])\*(?!\s)([^*\n]+?)\*(?![\w*])|(?<!\w)_(?!\s)([^_\n]+?)_(?!\w)|<(https?:\/\/[^>\s]+)>|(https?:\/\/[^\s)<>]+[^\s)<>.,;:!?'"])/g;

/** A line's runs of plain, bold, italic, struck, code and linked text. */
export function parseInline(text: string, base: Omit<Span, "text"> = {}): Span[] {
  const out: Span[] = [];
  let at = 0;
  const plain = (s: string) => {
    if (!s) return;
    const last = out[out.length - 1];
    if (last && sameStyle(last, base)) last.text += s;
    else out.push({ ...base, text: s });
  };
  for (const m of text.matchAll(INLINE)) {
    plain(text.slice(at, m.index));
    at = m.index! + m[0].length;
    if (m[2] !== undefined) out.push({ ...base, code: true, text: m[2].replace(/^ (.*) $/, "$1") });
    else if (m[3] !== undefined || m[4] !== undefined) out.push(...parseInline(m[3] ?? m[4], { ...base, bold: true }));
    else if (m[5] !== undefined) out.push(...parseInline(m[5], { ...base, strike: true }));
    else if (m[6] !== undefined) out.push(...parseInline(m[6], { ...base, href: m[7] }));
    else if (m[8] !== undefined || m[9] !== undefined) out.push(...parseInline(m[8] ?? m[9], { ...base, italic: true }));
    else {
      const url = m[10] ?? m[11];
      out.push({ ...base, href: url, text: url });
    }
  }
  plain(text.slice(at));
  return out;
}

const sameStyle = (a: Omit<Span, "text">, b: Omit<Span, "text">) =>
  !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.code === !!b.code && !!a.strike === !!b.strike && a.href === b.href;

/** What a block says, without its marks: a table's rows, cell by cell. */
export function blockWords(b: Block): string {
  const said = (spans: Span[]) => spans.map((s) => s.text).join("");
  if ("spans" in b) return said(b.spans);
  if (b.kind === "table") return [b.head, ...b.rows].map((r) => r.map(said).join(" · ")).join("\n");
  return b.kind === "code" ? b.text : "";
}
