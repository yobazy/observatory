// The in-app browser: a dev server shown in the preview, as a tab beside the
// files (Browser.tsx draws it, browser.rs is the webview). One page at a
// time; opening another address sends the same tab there.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { IS_WEB } from "../web/platform";
import { enqueue } from "./queue";
import { flash, getState, setState, subscribe } from "./store";
import type { Agent } from "./types";
import { errorPrompt, problems, type LogEntry } from "./browserText";

/** The browser's tab in the preview: a path no file has. */
export const BROWSER_PATH = "observatory:browser";

export interface BrowserPage {
  /** Where it was asked to go; `nav` counts the asks, so going to the same
   *  address again still goes. */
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

/** The last `nav` the webview was sent to, so the tab coming back to the
 *  front doesn't send it there again. */
let sentNav = 0;
export const navSent = () => sentNav;
export const markNavSent = (nav: number) => (sentNav = nav);

// A reload of the app's own page leaves the browser webview behind, over
// the fresh UI: close it at start.
if (!isPreview()) void invoke("browser_close").catch(() => {});

/** Open `url` in the system browser. */
export async function openExternal(url: string): Promise<void> {
  if (isPreview()) {
    window.open(url, "_blank", "noopener");
    return;
  }
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(url);
}

/** Open a dev server's `url`: in the preview's browser tab, unless that's
 *  turned off in Settings, when it goes to the system browser. `from` is the
 *  agent that started it, who comments and errors go to first. */
export function openDevServer(url: string, from?: string | null): void {
  if (getState().prefs.devServersInApp === false) {
    void openExternal(url);
    return;
  }
  goTo(url, from);
}

/** Send the browser tab to `url`, opening it first if it isn't. */
export function goTo(url: string, from?: string | null): void {
  // The in-app browser is a webview of the Mac app's window.
  if (IS_WEB) return flash("The in-app browser needs the Mac app.");
  watchTab();
  setState((s) => {
    const files = [...(s.preview?.files ?? [])];
    let at = files.findIndex((f) => f.path === BROWSER_PATH);
    const tab = { path: BROWSER_PATH, kind: "web" as const, size: 0, modified: 0 };
    if (at < 0) {
      files.push({ ...tab, ...(from ? { from } : {}) });
      at = files.length - 1;
    } else if (from) {
      files[at] = { ...files[at], from };
    }
    const was = s.browser;
    return {
      // Seeing it means leaving Usage, Activity or Settings.
      view: "sessions",
      preview: { files, active: at },
      browser: {
        target: url,
        nav: (was?.nav ?? 0) + 1,
        url: was?.url ?? url,
        title: was && was.url === url ? was.title : "",
        loading: true,
        errors: was?.errors ?? 0,
        warnings: was?.warnings ?? 0,
        zoom: was?.zoom ?? 1,
      },
    };
  });
}

let watching = false;

/** Close the webview once its tab is closed, by × or by closing the preview. */
function watchTab() {
  if (watching) return;
  watching = true;
  subscribe(() => {
    const s = getState();
    if (!s.browser || s.preview?.files.some((f) => f.path === BROWSER_PATH)) return;
    setState({ browser: null });
    sentNav = 0;
    if (!isPreview()) void invoke("browser_close").catch(() => {});
  });
}

export function patchBrowser(patch: Partial<BrowserPage>) {
  setState((s) => (s.browser ? { browser: { ...s.browser, ...patch } } : {}));
}

/** What the page said since it loaded, oldest first. */
export async function browserLogs(): Promise<LogEntry[]> {
  if (isPreview()) return DEMO_LOGS;
  return invoke<LogEntry[]>("browser_logs");
}

export async function clearBrowserLogs(): Promise<void> {
  patchBrowser({ errors: 0, warnings: 0 });
  if (!isPreview()) await invoke("browser_clear_logs");
}

/** Hand the page's errors (and warnings, if asked) to `agent`: now if it's
 *  idle, else when its turn ends. */
export async function sendErrors(agent: Agent, warnings: boolean): Promise<void> {
  const page = getState().browser;
  if (!page) return;
  const list = problems(await browserLogs(), warnings);
  if (!list.length) return flash("Nothing to send: the page hasn't reported a problem.");
  const how = await enqueue(agent, errorPrompt(page.url, list));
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
