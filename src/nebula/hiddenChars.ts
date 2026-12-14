// Characters you can't see, taken out of text pasted or quoted into the
// reply box: zero-width ones, controls that turn text around (bidi overrides
// and isolates), Unicode tags and stray control characters, any of which
// can make what an agent reads differ from what you saw. What draws as part
// of something stays: a joiner inside an emoji (👩‍💻), the tags of the
// England, Scotland and Wales flags, a direction mark in right-to-left text,
// a joiner after a letter of a script that joins, a variation selector on
// the character it styles. Pure, so its tests run under Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/text/prompt-hidden-characters.ts

export type HiddenKind = "tag" | "zero-width" | "direction" | "selector" | "control" | "other";

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u;
const TAG = /[\u{E0000}-\u{E007F}]/u;
const DIRECTION = /[\u202A-\u202E\u2066-\u2069]/u;
const ZERO_WIDTH = /[\u00AD\u034F\u180E\u200B\u2060-\u2064\uFEFF]/u;
const OTHER = /[\u115F\u1160\u17B4\u17B5\u2065\u206A-\u206F\u3164\uFFA0\uFFF0-\uFFFB\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0080}-\u{E00FF}\u{E01F0}-\u{E0FFF}]/u;
/** Kept in right-to-left text, where they mean something. */
const MARK = /[\u061C\u200E\u200F]/u;
const JOINER = /[\u200C\u200D]/u;
const SELECTOR = /[\u180B-\u180D\u180F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u;

const RTL = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;
const JOINING =
  /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Nko}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Myanmar}\p{Script=Khmer}\p{Script=Tibetan}\p{Script=Mongolian}]/u;
const EMOJI_PART = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F]/u;
const PICTOGRAPH = /\p{Extended_Pictographic}/u;
const EMOJI = /\p{Emoji}/u;
const IDEOGRAPH = /\p{Ideographic}/u;
const MONGOLIAN = /\p{Script=Mongolian}/u;
/** England, Scotland and Wales: a black flag, its tags, a cancel tag. */
const SUBDIVISION_FLAG = /^\u{1F3F4}(?:\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F})/u;

/** Whether `ch` is one of the invisible ones, of any kind. */
const invisible = (ch: string) =>
  CONTROL.test(ch) || TAG.test(ch) || DIRECTION.test(ch) || ZERO_WIDTH.test(ch) || OTHER.test(ch) || MARK.test(ch) || JOINER.test(ch) || SELECTOR.test(ch);

/** Whether variation selector `sel` styles `base`. */
function selects(sel: string, base: string | undefined): boolean {
  if (!base || invisible(base)) return false;
  const cp = sel.codePointAt(0)!;
  if (cp === 0xfe0e || cp === 0xfe0f) return EMOJI.test(base);
  if (cp >= 0xe0100) return IDEOGRAPH.test(base);
  if (cp <= 0x180f) return MONGOLIAN.test(base);
  return IDEOGRAPH.test(base) || cp <= 0xfe06;
}

export interface Stripped {
  text: string;
  /** How many of each kind went; empty when none did. */
  removed: Partial<Record<HiddenKind, number>>;
}

/** `text` without the characters you can't see, and what went. `around` is
 *  the text it lands in, for whether right-to-left text is about. */
export function stripHidden(text: string, around = ""): Stripped {
  const src = text.replace(/\r\n?|[\u2028\u2029]/g, "\n");
  const rtl = RTL.test(src) || RTL.test(around);
  const cps = [...src];
  const removed: Stripped["removed"] = {};
  const out: string[] = [];
  const drop = (kind: HiddenKind) => (removed[kind] = (removed[kind] ?? 0) + 1);
  for (let i = 0; i < cps.length; i++) {
    const ch = cps[i];
    // The last character kept: one taken out never bridges a run.
    const prev = out[out.length - 1];
    const next = cps[i + 1];
    if (ch === "\u{1F3F4}") {
      const flag = SUBDIVISION_FLAG.exec(cps.slice(i, i + 7).join(""));
      if (flag) {
        out.push(flag[0]);
        i += [...flag[0]].length - 1;
        continue;
      }
    }
    if (TAG.test(ch)) drop("tag");
    else if (DIRECTION.test(ch)) drop("direction");
    else if (MARK.test(ch)) {
      if (rtl && prev !== undefined && !invisible(prev)) out.push(ch);
      else drop("direction");
    } else if (ZERO_WIDTH.test(ch)) drop("zero-width");
    else if (JOINER.test(ch)) {
      const emoji = ch === "\u200D" && prev !== undefined && EMOJI_PART.test(prev) && next !== undefined && PICTOGRAPH.test(next);
      const script = prev !== undefined && JOINING.test(prev) && (next === undefined || !invisible(next));
      if (emoji || script) out.push(ch);
      else drop("zero-width");
    } else if (SELECTOR.test(ch)) {
      if (selects(ch, prev)) out.push(ch);
      else drop("selector");
    } else if (CONTROL.test(ch)) drop("control");
    else if (OTHER.test(ch) || (ch.length === 1 && /[\uD800-\uDFFF]/.test(ch))) drop("other");
    else out.push(ch);
  }
  return { text: out.join(""), removed };
}

const NAMES: Record<HiddenKind, string> = {
  tag: "Unicode tags",
  "zero-width": "zero-width characters",
  direction: "text direction controls",
  selector: "stray variation selectors",
  control: "control characters",
  other: "other invisible characters",
};

/** What the box says it took out, or null when nothing went. */
export function hiddenNote(removed: Stripped["removed"]): string | null {
  const kinds = (Object.keys(NAMES) as HiddenKind[]).filter((k) => removed[k]);
  const count = kinds.reduce((n, k) => n + removed[k]!, 0);
  if (!count) return null;
  const what = kinds.map((k) => NAMES[k]).join(", ");
  return `${count === 1 ? "1 hidden character" : `${count} hidden characters`} removed (${what}). Hidden characters can carry instructions you can't see.`;
}

/** Two tallies as one, for a note that counts a paste and a quote. */
export function addRemoved(a: Stripped["removed"], b: Stripped["removed"]): Stripped["removed"] {
  const out = { ...a };
  for (const [k, n] of Object.entries(b) as [HiddenKind, number][]) out[k] = (out[k] ?? 0) + n;
  return out;
}
