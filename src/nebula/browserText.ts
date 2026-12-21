// The in-app browser's plain parts: what the address bar makes of what's
// typed, and the prompt that hands a page's errors to an agent. Kept free of
// the app so their tests run under plain Node.

/** One thing the page said (browser.js keeps them, browser.rs lists them). */
export interface LogEntry {
  at: number;
  kind: "console" | "exception" | "network";
  level: "error" | "warn" | "info" | "log" | "debug";
  text: string;
  url?: string;
  method?: string;
  status?: number;
  /** Where an exception was thrown: `file:line:col`. */
  source?: string;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What the address bar goes to for what was typed: a port alone is this
 *  machine's, a bare host gets http (local) or https (the rest of the web).
 *  Null for nothing at all. */
export function addressOf(typed: string): string | null {
  const t = typed.trim();
  if (!t) return null;
  if (/^\d{2,5}$/.test(t)) return `http://localhost:${t}`;
  if (/^:\d{2,5}(\/.*)?$/.test(t)) return `http://localhost${t}`;
  if (/^https?:\/\//i.test(t)) return t;
  const local = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[\w-]+\.localhost)(:\d+)?(\/|$)/i.test(t);
  return `${local ? "http" : "https"}://${t}`;
}

/** Whether `url` is on this machine: a dev server, which opens in the app. */
export function isLocalUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/.test(h) || h.endsWith(".localhost");
  } catch {
    return false;
  }
}

/** Where a link opens: "here" in a tab, or "outside" in the system browser.
 *  Web links go outside unless `web` is on (you're signed in there), dev
 *  servers come here unless `dev` is off; `local` is the address as written,
 *  since pc's localhost is opened at pc's own. `other` picks the other one. */
export function linkPlace(url: string, opts: { local?: string; web?: boolean; dev?: boolean }, other = false): "here" | "outside" {
  if (!/^https?:\/\//i.test(url)) return "outside";
  const here = isLocalUrl(opts.local ?? url) ? opts.dev !== false : opts.web === true;
  return here !== other ? "here" : "outside";
}

/** Which of the open tabs' addresses shows `url`, and whether it has to go
 *  there: one on that very page stays as it is, and a dev server's root
 *  opens the tab on that server, wherever in it you are. Null for a new tab. */
export function tabFor(open: string[], url: string): { tab: number; go: boolean } | null {
  const read = (u: string) => {
    try {
      return new URL(u);
    } catch {
      return null;
    }
  };
  const to = read(url);
  if (!to) return null;
  const pages = open.map(read);
  const same = pages.findIndex((p) => p?.href === to.href);
  if (same >= 0) return { tab: same, go: false };
  // Only a server with a port of its own: github.com's root isn't every repo.
  if (!to.port) return null;
  const server = pages.findIndex((p) => p?.origin === to.origin);
  return server < 0 ? null : { tab: server, go: to.pathname !== "/" || !!to.search || !!to.hash };
}

/** Where `url` opens among the tabs' addresses, `from` the empty tab it was
 *  picked in, if it was: a tab already on it or on its dev server (tabFor),
 *  else that empty tab, else a new one (null). */
export function tabTo(open: string[], url: string, from: number | null = null): { tab: number; go: boolean } | null {
  return tabFor(open, url) ?? (from !== null && from >= 0 && from < open.length && !open[from] ? { tab: from, go: true } : null);
}

/** A saved tab's page, as it comes back after a relaunch: on where it was,
 *  at full size (its new webview starts at 100%), loading. */
export function restoredPage<P extends { url: string; target: string; zoom: number; loading: boolean }>(page: P): P {
  return { ...page, target: page.url, zoom: 1, loading: !!page.url };
}

/** Lets through `max` calls in any `ms`, and no more. */
export function rateGate(max: number, ms: number): (now: number) => boolean {
  let at: number[] = [];
  return (now) => {
    at = at.filter((t) => now - t < ms);
    if (at.length >= max) return false;
    at.push(now);
    return true;
  };
}

/** An address the short way: no scheme, no trailing slash. */
export const prettyUrl = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

/** Whether two boxes overlap: a menu over the browser. */
export const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The entries worth an agent's time: errors, and warnings if asked. */
export function problems(logs: LogEntry[], warnings = false): LogEntry[] {
  return logs.filter((l) => l.level === "error" || (warnings && l.level === "warn"));
}

/** The same message said again, folded into one line with a count. */
function folded(logs: LogEntry[]): { entry: LogEntry; times: number }[] {
  const out: { entry: LogEntry; times: number }[] = [];
  for (const l of logs) {
    const same = out.find((o) => o.entry.text === l.text && o.entry.kind === l.kind);
    if (same) same.times++;
    else out.push({ entry: l, times: 1 });
  }
  return out;
}

const KIND: Record<LogEntry["kind"], string> = { console: "console", exception: "uncaught", network: "network" };

/** At most this much of each message: a stack trace says enough by then. */
const MAX_LINE = 1200;
const MAX_ENTRIES = 30;

/** The prompt that hands `logs` to an agent: what the page at `url` said,
 *  each message once, newest kept when there are too many. */
export function errorPrompt(url: string, logs: LogEntry[]): string {
  const rows = folded(logs).slice(-MAX_ENTRIES);
  const lines = rows.map(({ entry, times }, i) => {
    const text = entry.text.length > MAX_LINE ? `${entry.text.slice(0, MAX_LINE)}…` : entry.text;
    const where = entry.source ? ` (at ${entry.source})` : "";
    const again = times > 1 ? ` (${times} times)` : "";
    const indented = text.replace(/\n/g, "\n   ");
    return `${i + 1}. [${KIND[entry.kind]} ${entry.level}]${where}${again} ${indented}`;
  });
  const skipped = folded(logs).length - rows.length;
  const more = skipped > 0 ? `\n\n(${skipped} older ${skipped === 1 ? "message" : "messages"} left out.)` : "";
  return `The page at ${url} reported these problems in the browser. Please find the cause and fix it:\n\n${lines.join("\n")}${more}`;
}

/** What a live page's comments are filed under: the page without its query
 *  or hash, so a reload keeps them. */
export function pageKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url;
  }
}
