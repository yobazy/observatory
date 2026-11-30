// What a click in comment mode tells the agent, beyond the element's
// selector and text (pick.js gathers it in the page): its computed styles,
// box, nearby text, accessibility role and name, a few attributes, the
// React components it sits in with the source file and line when the page
// has them, and a cropped screenshot of it saved as a file (pick_shot.rs).
// The page is untrusted, so everything is checked again here: capped,
// secrets redacted, URLs stripped of their query. Then each comment becomes
// one compact block, with only the styles its note is about. Kept free of
// the app so its tests run under plain Node.
//
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/main/browser/element-grab/browser-grab-payload.ts,
// src/shared/browser/element-grab/browser-grab-types.ts

export interface PickExtra {
  styles?: Record<string, string>;
  rect?: { x: number; y: number; width: number; height: number };
  nearby?: string[];
  role?: string;
  name?: string;
  attrs?: Record<string, string>;
  react?: { components: string[]; source?: string };
  /** A cropped screenshot of the element, a file the agent can open. */
  shot?: string;
}

export const CAPS = {
  selector: 700,
  text: 200,
  nearby: 5,
  nearbyText: 120,
  style: 120,
  attr: 200,
  attrs: 10,
  components: 6,
  component: 60,
  source: 300,
  stack: 3000,
  name: 100,
};

/** Substrings that mark a value as a secret. */
const SECRET = /access_token|auth_token|api_?key|client_secret|oauth_state|x-amz-|session_?id|csrf|secret|passw(?:or)?d|bearer|\b(?:sk|pk|rk)-[A-Za-z0-9]{8,}|\bgh[pousr]_[A-Za-z0-9]{8,}|\bxox[abpr]-/i;
export const REDACTED = "[redacted]";

const STYLE_KEYS = [
  "display",
  "position",
  "width",
  "height",
  "margin",
  "padding",
  "color",
  "background-color",
  "border",
  "border-radius",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "text-align",
  "z-index",
];
const ATTR_NAMES = /^(id|class|name|type|role|href|src|alt|title|placeholder|for|action|method|aria-[\w-]+)$/;

const str = (v: unknown, max: number): string => {
  if (typeof v !== "string") return "";
  const t = v.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** A URL with its query and fragment taken off, or empty when it isn't an
 *  http(s) or file URL a person could open. */
export function cleanUrl(u: string): string {
  const t = u.trim();
  // Without a `user:password@` before the host, too.
  if (/^(https?:|file:)/i.test(t)) return t.replace(/[?#].*$/, "").replace(/^(https?:\/\/)[^/@]*@/i, "$1");
  if (/^[./\w-][^:]*$/.test(t)) return t.replace(/[?#].*$/, "");
  return "";
}

export function redact(v: string): string {
  return SECRET.test(v) ? REDACTED : v;
}

/** Where a React 19 element was made, from its `_debugStack`: the first
 *  frame that isn't React's own, as a path relative to the page's server,
 *  and its line. Null when there's none. */
export function parseDebugStack(stack: string): string | null {
  for (const raw of stack.split("\n")) {
    const m = raw.match(/(?:\(|@|\bat\s)((?:https?:\/\/[^/\s)]+)?\/?[^\s()]*?):(\d+):(\d+)\)?\s*$/);
    if (!m) continue;
    let file = m[1];
    if (/node_modules|react-dom|react\.development|jsx-(dev-)?runtime|react-stack-top-frame|chunk-[A-Z0-9]+\.js|\/deps\//i.test(file)) continue;
    if (!file || /^(native|<anonymous>)$/.test(file)) continue;
    file = file
      .replace(/^https?:\/\/[^/]+/, "")
      .replace(/^\/@fs\//, "/")
      .replace(/^webpack-internal:\/\/\/(\.\/)?/, "")
      .replace(/^file:\/\//, "")
      .replace(/\?.*$/, "");
    if (!file || SECRET.test(file)) continue;
    return `${file}:${m[2]}`;
  }
  return null;
}

/** The pick's own selector, tag and text, checked like the rest: each on
 *  one line and capped, and the tag only ever a tag's name, since all three
 *  go into the prompt as the page sent them. */
export function pickTarget(raw: Record<string, unknown>): { selector: string; tag: string; text: string } {
  const one = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
  const tag = one(raw.tag, 40).toLowerCase();
  return { selector: one(raw.selector, CAPS.selector), tag: /^[a-z][a-z0-9-]*$/.test(tag) ? tag : "element", text: one(raw.text, CAPS.text) };
}

/** The part of the element's box (`r`, window points) that's inside the
 *  preview's frame, for the screenshot: a box the page says reaches past the
 *  frame would otherwise capture whatever is beside it on screen. Null when
 *  none of it shows. */
export function clipRect(
  r: { x: number; y: number; w: number; h: number },
  frame: { left: number; top: number; right: number; bottom: number },
): { x: number; y: number; w: number; h: number } | null {
  const x = Math.max(r.x, frame.left);
  const y = Math.max(r.y, frame.top);
  const w = Math.min(r.x + r.w, frame.right) - x;
  const h = Math.min(r.y + r.h, frame.bottom) - y;
  return w >= 1 && h >= 1 ? { x, y, w, h } : null;
}

/** The pick as the page sent it, checked: capped, redacted, and only what
 *  the app reads. */
export function sanitizePick(raw: Record<string, unknown>): PickExtra {
  const out: PickExtra = {};
  const styles = raw.styles && typeof raw.styles === "object" ? (raw.styles as Record<string, unknown>) : null;
  if (styles) {
    const s: Record<string, string> = {};
    for (const k of STYLE_KEYS) {
      const v = str(styles[k], CAPS.style);
      if (v) s[k] = v;
    }
    out.styles = s;
  }
  const r = raw.rect as Record<string, unknown> | undefined;
  if (r && [r.x, r.y, r.width, r.height].every((n) => typeof n === "number" && Number.isFinite(n)))
    out.rect = { x: Math.round(r.x as number), y: Math.round(r.y as number), width: Math.round(r.width as number), height: Math.round(r.height as number) };
  if (Array.isArray(raw.nearby))
    out.nearby = raw.nearby
      .map((t) => redact(str(t, CAPS.nearbyText)))
      .filter(Boolean)
      .slice(0, CAPS.nearby);
  const a = raw.a11y as Record<string, unknown> | undefined;
  if (a) {
    out.role = str(a.role, 40) || undefined;
    out.name = redact(str(a.name, CAPS.name)) || undefined;
  }
  const attrs = raw.attrs as Record<string, unknown> | undefined;
  if (attrs && typeof attrs === "object") {
    const keep: Record<string, string> = {};
    for (const [k, v] of Object.entries(attrs).slice(0, 30)) {
      if (!ATTR_NAMES.test(k) || Object.keys(keep).length >= CAPS.attrs) continue;
      let val = str(v, CAPS.attr);
      if (k === "href" || k === "src" || k === "action") val = cleanUrl(val);
      if (!val) continue;
      // A field's type ("password") says what it is; any other value that
      // looks like a secret is redacted.
      keep[k] = k === "type" ? val : redact(val);
    }
    if (Object.keys(keep).length) out.attrs = keep;
  }
  const re = raw.react as Record<string, unknown> | null | undefined;
  if (re && typeof re === "object") {
    const components = Array.isArray(re.components)
      ? re.components
          .map((c) => str(c, CAPS.component))
          .filter((c) => /^[A-Za-z_$][\w$.]*$/.test(c))
          .slice(-CAPS.components)
      : [];
    const given = str(re.source, CAPS.source);
    const source = (given && !SECRET.test(given) ? given : null) ?? (typeof re.stack === "string" ? parseDebugStack(re.stack.slice(0, CAPS.stack)) : null);
    if (components.length || source) out.react = { components, ...(source ? { source: str(source, CAPS.source) } : {}) };
  }
  return out;
}

/** The styles a note is about, by its words: color for "color", sizes for
 *  "bigger", none for a note about wording. */
const STYLE_WORDS: [RegExp, string[]][] = [
  [/colou?r|background|dark|light|contrast|bg\b/i, ["color", "background-color"]],
  [/font|\btext\b|bold|weight|italic|typeface|line height|leading/i, ["font-family", "font-size", "font-weight", "line-height"]],
  [/spac|padding|margin|gap|tight|cramped|breath|room/i, ["margin", "padding"]],
  [/size|width|height|wider|narrower|taller|shorter|bigger|smaller|larger/i, ["width", "height"]],
  [/align|center|centre|left|right|justify/i, ["text-align", "display"]],
  [/border|outline|round|radius|corner/i, ["border", "border-radius"]],
  [/layout|position|overlap|stack|on top|behind|z-index|layer|flex|grid|column|row/i, ["display", "position", "z-index"]],
];

export function relevantStyles(styles: Record<string, string> | undefined, note: string): [string, string][] {
  if (!styles) return [];
  const keys = new Set<string>();
  for (const [re, ks] of STYLE_WORDS) if (re.test(note)) ks.forEach((k) => keys.add(k));
  return STYLE_KEYS.filter((k) => keys.has(k) && styles[k]).map((k) => [k, styles[k]]);
}

/** The lines under a comment's first line: where it's from in the code, the
 *  screenshot, what's around it, and the styles the note is about. */
export function pickLines(x: PickExtra | undefined, note: string): string[] {
  if (!x) return [];
  const lines: string[] = [];
  const who = [x.role && x.name ? `${x.role} "${x.name}"` : x.role, x.react?.components.length ? `in ${x.react.components.map((c) => `<${c}>`).join(" ")}` : ""]
    .filter(Boolean)
    .join(", ");
  if (who) lines.push(`Is: ${who}`);
  if (x.react?.source) lines.push(`Code: ${x.react.source}`);
  if (x.shot) lines.push(`Screenshot: ${x.shot}`);
  if (x.rect) lines.push(`Box: ${x.rect.width}×${x.rect.height} at ${x.rect.x},${x.rect.y}`);
  if (x.nearby?.length) lines.push(`Near: ${x.nearby.slice(0, 3).map((t) => `"${t}"`).join(", ")}`);
  const styles = relevantStyles(x.styles, note);
  if (styles.length) lines.push(`Styles now: ${styles.map(([k, v]) => `${k} ${v}`).join("; ")}`);
  return lines;
}
