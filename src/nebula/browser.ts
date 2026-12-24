// The in-app browser: web pages shown in the preview, each a tab beside the
// files (Browser.tsx draws the one in front, browser.rs is their webviews).
// And where a web link opens: here or in the system browser (`openLink`),
// the one rule every link in the app goes by.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isPreview } from "./client";
import { IS_WEB } from "../web/platform";
import type { PreviewFile, PreviewState } from "./preview";
import { enqueue } from "./queue";
import { OWN_THREAD } from "./ownThread";
import { whereOpened } from "./runs";
import { flash, getState, setState, subscribe } from "./store";
import type { Agent } from "./types";
import { errorPrompt, linkPlace, problems, rateGate, restoredPage, tabTo, type LogEntry } from "./browserText";

/** What a browser tab's path in the preview starts with; no file has it.
 *  The rest is its webview's number. */
const TAB_PATH = "observatory:browser-";
/** The most tabs at once, as browser.rs has it: each is a web process. */
const MAX_TABS = 12;

export interface BrowserPage {
  /** The project that opened the tab, or an isolated scratch tab. */
  designOwner?: string;
  /** Where it was asked to go, "" for a new tab; `nav` counts the asks, so
   *  going to the same address again still goes. */
  target: string;
  nav: number;
  /** Where it is now, after links and redirects. */
  url: string;
  title: string;
  loading: boolean;
  errors: number;
  warnings: number;
  /** The page's zoom, 1 for 100%: kept here so it survives the tab going
   *  behind another file, as the webview's own zoom does. */
  zoom: number;
}

/** A browser tab of the preview. */
export type BrowserTab = PreviewFile & { page: BrowserPage };

export const isTab = (f: PreviewFile | undefined): f is BrowserTab => f?.kind === "web" && !!f.page;
/** Its webview's label. */
export const labelOf = (tab: Pick<PreviewFile, "path">) => tab.path.slice("observatory:".length);

const openTabs = (): BrowserTab[] => (getState().preview?.files ?? []).filter(isTab);

/** The last `nav` each tab's webview was sent to, so a tab coming back to
 *  the front doesn't send it there again. */
const sentNav = new Map<string, number>();
export const navSent = (label: string) => sentNav.get(label);
export const markNavSent = (label: string, nav: number) => void sentNav.set(label, nav);

// A reload of the app's own page leaves the tabs' webviews behind, over
// the fresh UI: close them at start. Only the main window's: the mini board
// and Quick entry load this page too, and have no tabs of their own.
const main = !new URLSearchParams(location.search).get("view");
if (main && !isPreview() && !IS_WEB) void invoke("browser_close", { tab: null }).catch(() => {});

/** Open `url` in the system browser. */
export async function openExternal(url: string): Promise<void> {
  if (isPreview()) {
    window.open(url, "_blank", "noopener");
    return;
  }
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(url).catch(() => {});
}

/** Open a web or mail link where it goes (linkPlace): a page here is a tab
 *  of the preview. `from` is the thread it was in; a `localhost` one pc's
 *  thread printed opens at pc's address. `other`: with ⌥ held, the place it
 *  wouldn't have gone. */
export function openLink(url: string, from?: string | null, other = false): void {
  const at = from && /^https?:/i.test(url) ? whereOpened(url, from) : url;
  const { prefs } = getState();
  // The in-app browser is a webview of the Mac app's window.
  const place = IS_WEB ? "outside" : linkPlace(at, { local: url, web: prefs.webLinksInApp, dev: prefs.devServersInApp }, other);
  if (place === "here") openHere(at, from);
  else void openExternal(at);
}

/** Open a dev server's `url`: in a tab here, unless that's turned off in
 *  Settings, when it goes to the system browser. `from` is the agent that
 *  started it, who comments and errors go to first. */
export const openDevServer = (url: string, from?: string | null, other = false): void => {
  const here = (getState().prefs.devServersInApp !== false) !== other;
  if (here) openHere(url, from);
  else void openExternal(url);
};

/** Open `url` in a tab here: the one already on it (or on its dev server),
 *  else the empty tab it was picked in (`into`, its path), else a new one. */
export function openHere(url: string, from?: string | null, into?: string): void {
  if (IS_WEB) return flash("The in-app browser needs the Mac app.");
  // Its webviews are the main window's: a thread's own window has none.
  if (OWN_THREAD) return void openExternal(url);
  const tabs = openTabs();
  const at = tabTo(
    tabs.map((t) => t.page.url || t.page.target),
    url,
    into ? tabs.findIndex((t) => t.path === into) : null,
  );
  const tab = at && openTabs()[at.tab];
  if (!tab) return newTab(url, from);
  const files = getState().preview!.files;
  const active = files.indexOf(tab);
  const again = at.go || getState().preview!.active === active;
  setState({
    view: "sessions",
    preview: { active, files: files.map((f) => (f === tab ? { ...tab, from: from ?? tab.from, ...(again ? { page: sent(tab.page, url) } : {}) } : f)) },
  });
}

/** `page`, sent to `url`. */
const sent = (page: BrowserPage, url: string): BrowserPage => ({
  ...page,
  target: url,
  nav: page.nav + 1,
  url: page.url || url,
  title: page.url === url ? page.title : "",
  loading: true,
});

/** A new tab in front, on `url`, or empty with its address bar ready. */
export function newTab(url = "", from?: string | null): void {
  if (IS_WEB) return flash("The in-app browser needs the Mac app.");
  if (OWN_THREAD) return url ? void openExternal(url) : flash("The in-app browser is in the main window.");
  const open = openTabs();
  if (open.length >= MAX_TABS) return flash(`${MAX_TABS} browser tabs are open. Close one first.`);
  watchTabs();
  const taken = open.map((t) => Number(t.path.slice(TAB_PATH.length)));
  const n = (lastTab = Math.max(lastTab, 0, ...taken) + 1);
  const designOwner = getState().selectedProject || crypto.randomUUID();
  const page: BrowserPage = { designOwner, target: url, nav: url ? 1 : 0, url, title: "", loading: !!url, errors: 0, warnings: 0, zoom: 1 };
  const tab: BrowserTab = { path: `${TAB_PATH}${n}`, kind: "web", size: 0, modified: 0, page, ...(from ? { from } : {}) };
  setState((s) => {
    const files = [...(s.preview?.files ?? []), tab];
    // Seeing it means leaving Usage, Activity or Settings.
    return { view: "sessions", preview: { files, active: files.length - 1 } };
  });
}
/** Numbers aren't used twice: a closed tab's webview may still be going. */
let lastTab = 0;

/** Send the tab at `path` to `url`: its address bar. */
export const goTo = (path: string, url: string) => patchTab(path, (page) => sent(page, url));

/** Change the page of the tab at `path`, if it's still open. */
export function patchTab(path: string, patch: Partial<BrowserPage> | ((page: BrowserPage) => BrowserPage)) {
  setState((s) => {
    const at = s.preview?.files.findIndex((f) => f.path === path) ?? -1;
    const tab = s.preview?.files[at];
    if (!isTab(tab)) return {};
    const page = typeof patch === "function" ? patch(tab.page) : { ...tab.page, ...patch };
    return { preview: { ...s.preview!, files: s.preview!.files.map((f, i) => (i === at ? { ...tab, page } : f)) } };
  });
}

/** A saved preview with its browser tabs where they were: each opens its
 *  page again once it's in front. A tab saved without one is left out. */
export function restoredTabs(saved: PreviewState | null): PreviewState | null {
  if (!saved) return null;
  const front = saved.files[saved.active];
  const files = saved.files
    .filter((f) => f.kind !== "web" || isTab(f))
    .map((f) => (isTab(f) ? { ...f, page: restoredPage(f.page) } : f));
  if (!files.length) return null;
  return { files, active: Math.max(0, files.findIndex((f) => f.path === front?.path)) };
}

let watching = false;

/** Follow the tabs' webviews from the first one on: close each once its tab
 *  is closed, by × or with the preview, and keep every tab's address and
 *  title, in front or behind. */
export function watchTabs() {
  if (watching || isPreview() || IS_WEB) return;
  watching = true;
  let open = new Set(openTabs().map(labelOf));
  let seen = getState().preview;
  subscribe(() => {
    const { preview } = getState();
    if (preview === seen) return;
    seen = preview;
    const now = new Set(openTabs().map(labelOf));
    for (const tab of open) {
      if (now.has(tab)) continue;
      sentNav.delete(tab);
      void invoke("browser_close", { tab }).catch(() => {});
    }
    open = now;
  });
  const path = (tab: string) => `observatory:${tab}`;
  void listen<{ tab: string; url: string; loading: boolean }>("browser-load", ({ payload: p }) =>
    patchTab(path(p.tab), { url: p.url, loading: p.loading, ...(p.loading ? { errors: 0, warnings: 0 } : {}) }),
  );
  void listen<{ tab: string; title: string }>("browser-title", ({ payload: p }) => patchTab(path(p.tab), { title: p.title }));
  // A page's own new-window link: its site's is a tab beside it, another
  // site's goes where links go. A script can ask for these on its own, so
  // only so many in a row count.
  const allow = rateGate(4, 2_000);
  void listen<{ tab: string; url: string; own: boolean }>("browser-window", ({ payload: p }) => {
    const tab = openTabs().find((t) => labelOf(t) === p.tab);
    if (!tab || !allow(Date.now())) return;
    if (p.own) newTab(p.url, tab.from);
    else openLink(p.url);
  });
}

/** What the page said since it loaded, oldest first. */
export async function browserLogs(tab: BrowserTab): Promise<LogEntry[]> {
  if (isPreview()) return DEMO_LOGS;
  return invoke<LogEntry[]>("browser_logs", { tab: labelOf(tab) });
}

export async function clearBrowserLogs(tab: BrowserTab): Promise<void> {
  patchTab(tab.path, { errors: 0, warnings: 0 });
  if (!isPreview()) await invoke("browser_clear_logs", { tab: labelOf(tab) });
}

/** Hand the page's errors (and warnings, if asked) to `agent`: now if it's
 *  idle, else when its turn ends. */
export async function sendErrors(tab: BrowserTab, agent: Agent, warnings: boolean): Promise<void> {
  const list = problems(await browserLogs(tab), warnings);
  if (!list.length) return flash("Nothing to send: the page hasn't reported a problem.");
  const how = await enqueue(agent, errorPrompt(tab.page.url, list));
  const n = list.length;
  const what = `${n} ${n === 1 ? "problem" : "problems"}`;
  flash(how === "sent" ? `Sent ${what} to ${agent.name}` : `${agent.name} is mid-turn: the ${what} go when it ends`);
}

/** The browser preview's stand-in for a page's list. */
const DEMO_LOGS: LogEntry[] = [
  {
    at: Date.now() - 42_000,
    kind: "network",
    level: "error",
    text: "GET http://localhost:5173/api/cart → 500 Internal Server Error",
    url: "http://localhost:5173/api/cart",
    method: "GET",
    status: 500,
  },
  {
    at: Date.now() - 41_000,
    kind: "exception",
    level: "error",
    text: "TypeError: Cannot read properties of undefined (reading 'total')\n    at CartSummary (CartSummary.tsx:18:31)",
    source: "http://localhost:5173/src/CartSummary.tsx:18:31",
  },
  { at: Date.now() - 30_000, kind: "console", level: "warn", text: "Each child in a list should have a unique \"key\" prop." },
];
