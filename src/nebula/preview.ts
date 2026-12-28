// Previews of files an agent made or pointed at: an HTML mockup, a Markdown
// doc, an image. Paths in a terminal light up on hover (termpaths.ts) with a
// card, and a click opens them here: over the terminal, or beside it
// (Settings › Reading & previews). `nebula open <file>` from an agent opens
// them too. The files reach the webview through `preview://` (preview.rs),
// which serves only what was opened for preview.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IS_WEB, isPreview, onFilesOpened } from "./client";
import type { Dock } from "./workspaceItems";
import type { BrowserPage } from "./browser";
import { invokeOn, machineAt } from "./hubs";
import { flash, getState, setState } from "./store";
import { addToShelf, noteOpened } from "./shelf";
import { noteMadePaths } from "./madeStore";
import { addReaderFile, isMarkdown, sameFile } from "./readerFileTabs";
import { openInApp } from "./openInApp";
import { OWN_THREAD } from "./ownThread";
import { showsFilesOf } from "./windowsOpen";

export type PreviewKind = "html" | "markdown" | "image" | "video" | "pdf" | "csv" | "text" | "web";

export interface PreviewFile {
  path: string;
  kind: PreviewKind;
  size: number;
  modified: number;
  /** The agent whose terminal or `nebula open` showed it: who comments on
   *  it go to. Unset for a file opened some other way. */
  from?: string;
  /** A browser tab's page (kind "web", browser.ts). */
  page?: BrowserPage;
  /** The machine it's on, when it isn't this one: its server sends it. */
  machine?: string;
  /** The line a link pointed at, to show it there; `key` tells one click
   *  from the next on the same line. */
  goto?: { line: number; key: number };
}

export interface PreviewState {
  dock?: Dock;
  files: PreviewFile[];
  active: number;
}

/** Keep Reader visible for desktop images unless the user chose a placement. */
export function besideThread(preview: PreviewState | null, placement?: "over" | "beside"): boolean {
  if (!preview) return false;
  if (placement) return placement === "beside";
  return !IS_WEB && preview.files[preview.active]?.kind === "image";
}

const tilde = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");
export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const dirName = (path: string) => tilde(path.slice(0, path.lastIndexOf("/")) || "/");

/** The `preview://` URL a file is served at. Each segment is encoded on its
 *  own, so a page's relative links resolve against its folder. */
export function previewUrl(path: string, rev = 0, pick = false, machine?: string): string {
  if (isPreview() && kindOf(path) === "image") return demoPicture(path);
  // The web build gets the same files from its server, under /preview, and
  // the Mac app another machine's from that machine's.
  const there = machine && getState().hubs[machine]?.url.replace(/\/+$/, "");
  const url = (there ? `${there}/preview` : IS_WEB ? "/preview" : "preview://localhost") + path.split("/").map(encodeURIComponent).join("/");
  // `pick=1` has preview.rs add comment mode's script to the page.
  const query = [rev ? `rev=${rev}` : "", pick ? "pick=1" : ""].filter(Boolean).join("&");
  return query ? `${url}?${query}` : url;
}

/** The browser preview has no files: a picture stands in for each, colored
 *  by its name and labeled with it. */
function demoPicture(path: string): string {
  const name = baseName(path);
  // The film brings its own (scripts/demo/pictures.mjs).
  const own = (window as { demoPictures?: Record<string, string> }).demoPictures?.[name];
  if (own) return own;
  // Real ones, when a script serves them (localStorage["mock.pictures"], a base address).
  const real = localStorage.getItem("mock.pictures");
  if (real) return real + name;
  let hue = 0;
  for (const c of name) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  const tall = /phone/.test(name);
  const [w, h] = tall ? [390, 640] : [800, 500];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 45% 32%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360} 50% 18%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><rect x="${w * 0.08}" y="${h * 0.1}" width="${w * 0.5}" height="${h * 0.06}" rx="6" fill="rgb(255 255 255 / .55)"/><rect x="${w * 0.08}" y="${h * 0.22}" width="${w * 0.84}" height="${h * 0.4}" rx="10" fill="rgb(255 255 255 / .12)"/><text x="${w / 2}" y="${h * 0.85}" fill="white" font-family="sans-serif" font-size="${tall ? 18 : 26}" text-anchor="middle">${name}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function kindOf(path: string): PreviewKind {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "html" || ext === "htm") return "html";
  if (isMarkdown(path)) return "markdown";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "ico", "bmp"].includes(ext)) return "image";
  if (["mp4", "m4v", "mov", "webm"].includes(ext)) return "video";
  if (ext === "pdf") return "pdf";
  if (ext === "csv" || ext === "tsv") return "csv";
  return "text";
}

/** A pinned file belongs to exactly one machine. Never fall back to a different disk. */
export async function describeOn(path: string, machine: string | null): Promise<PreviewFile> {
  const file = isPreview() ? { path, kind: kindOf(path), size: 0, modified: 0 } : await invokeOn<PreviewFile>(machine, "open_preview", { path });
  return machine ? { ...file, machine } : file;
}

/** Let `preview://` serve `path`, and say what it is. `from`, the thread
 *  that named it, says whose disk it's on: pc's thread means pc's, in a
 *  checkout there or not. A path that isn't there is looked for where its
 *  checkout is, else here. */
export async function describe(path: string, from?: string | null): Promise<PreviewFile> {
  if (isPreview()) return { path, kind: kindOf(path), size: 0, modified: 0 };
  const on = (machine: string | null) => describeOn(path, machine);
  const threads = from ? (getState().machineOf[from] ?? null) : null;
  const other = machineAt(path);
  if (!threads || threads === other) return on(other);
  try {
    return await on(threads);
  } catch (e) {
    return on(other).catch(() => Promise.reject(e));
  }
}

/** A previewed file's text: Markdown, code. */
export async function readText(path: string, machine?: string): Promise<string> {
  if (isPreview()) return demoText(path);
  return invokeOn<string>(machine ?? null, "read_preview_text", { path });
}

/** A previewed file's bytes: a PDF, for pdf.js. */
export async function readBytes(path: string, machine?: string): Promise<ArrayBuffer> {
  if (isPreview()) throw new Error("the browser preview has no files to read");
  if (machine) throw new Error(`This PDF is on ${machine}, and PDFs open here only from this Mac.`);
  return invoke<ArrayBuffer>("read_preview_bytes", { path });
}

/** When a previewed file last changed, in ms; -1 when that can't be said. */
export async function modifiedAt(path: string, machine?: string): Promise<number> {
  const [at] = await invokeOn<number[]>(machine ?? null, "preview_modified", { paths: [path] }).catch(() => [-1]);
  return at ?? -1;
}

/** Counts up each time `file` is written, for previewUrl, so an agent
 *  redoing it shows at once; and a way to count up now, to reload it. */
export function useRev(file: PreviewFile | undefined): [number, () => void] {
  const [rev, setRev] = useState(0);
  const path = file?.path;
  const machine = file?.machine;
  useEffect(() => {
    if (!path || isPreview()) return;
    let last = -1;
    const timer = setInterval(async () => {
      const modified = await modifiedAt(path, machine);
      if (last >= 0 && modified !== last) setRev((r) => r + 1);
      last = modified;
    }, 1000);
    return () => clearInterval(timer);
  }, [path, machine]);
  return [rev, useCallback(() => setRev((r) => r + 1), [])];
}

/** Open `paths` in the preview, `front` (or the first of them) in front.
 *  Files already open stay, so an agent showing three mockups in a row gets
 *  three tabs. `line`: a text file shows at that line.
 *  Background opens keep the resolved files in Reader until selected. */
export async function openPreview(paths: string[], from?: string | null, front?: string, line?: number, background = false): Promise<void> {
  const opened: PreviewFile[] = [];
  for (const path of paths) {
    try {
      opened.push({ ...(await describe(path, from)), ...(from ? { from } : {}), ...(line ? { goto: { line, key: Date.now() } } : {}) });
    } catch (e) {
      flash(`Couldn't preview ${tilde(path)}: ${e instanceof Error ? e.message : e}`, 6000);
    }
  }
  if (!opened.length) return;
  noteOpened(opened.map((f) => f.path));
  if (from) noteMadePaths(from, opened.map((f) => f.path));
  if (background) {
    setState((s) => ({ readerFiles: opened.reduce(addReaderFile, s.readerFiles) }));
    return;
  }
  showFiles(opened, front);
}

export function closeReaderFile(file: PreviewFile) {
  setState((s) => ({ readerFiles: s.readerFiles.filter((f) => f !== file) }));
}

export function showFiles(opened: PreviewFile[], front?: string) {
  setState((s) => {
    const files = [...(s.preview?.files ?? [])];
    let active = -1;
    for (const f of opened) {
      const at = files.findIndex((g) => sameFile(g, f));
      // Opened again without a source: it keeps the one it had.
      if (at >= 0) files[at] = { ...f, from: f.from ?? files[at].from };
      else files.push(f);
      if (active < 0) active = at >= 0 ? at : files.length - 1;
    }
    const asked = front ? files.findIndex((g) => g.path === front) : -1;
    if (asked >= 0) active = asked;
    return { preview: { files, active } };
  });
}

/** Open `path` from a link in the Read view: in the preview, at `line` for
 *  a text file, or with ⌘ (Ctrl elsewhere) held, in the app the Mac opens it
 *  with. */
export function openFileAt(e: { metaKey: boolean; ctrlKey: boolean }, path: string, line: number | undefined, from: string | null) {
  if (e.metaKey || e.ctrlKey) {
    void openInApp(path);
    return;
  }
  void openPreview([path], from, undefined, line);
}

export function closePreview() {
  setState({ preview: null });
}

export function closePreviewFile(index: number) {
  setState((s) => {
    if (!s.preview) return {};
    const files = s.preview.files.filter((_, i) => i !== index);
    if (!files.length) return { preview: null };
    const active = Math.min(s.preview.active > index ? s.preview.active - 1 : s.preview.active, files.length - 1);
    return { preview: { files, active } };
  });
}

export function showPreviewFile(index: number) {
  setState((s) => (s.preview ? { preview: { ...s.preview, active: index } } : {}));
}

/** Mount once: files an agent shows with `nebula open` open here. */
export function usePreviewEvents() {
  useEffect(
    () =>
      onFilesOpened((paths, agent) => {
        addToShelf(agent, [...paths].reverse(), true);
        const { prefs, selectedSession: sel } = getState();
        if (prefs.previewShownFiles === false || !showsFilesOf(agent, OWN_THREAD, sel && "Agent" in sel ? sel.Agent : null)) return;
        void openPreview(paths, agent);
      }),
    [],
  );
}

// ---- the hover card ----

export interface Hover {
  path: string;
  /** The agent whose terminal or shelf it's on, if any. */
  from?: string | null;
  /** Where the pointer was, in viewport px: the card sits beside it. */
  x: number;
  y: number;
}

let hover: Hover | null = null;
let overCard = false;
let showTimer: ReturnType<typeof setTimeout> | null = null;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
const hoverListeners = new Set<() => void>();
const SHOW_MS = 350;
const HIDE_MS = 250;

function setHover(next: Hover | null) {
  hover = next;
  hoverListeners.forEach((l) => l());
}

export function useHover(): Hover | null {
  return useSyncExternalStore(
    (l) => {
      hoverListeners.add(l);
      return () => hoverListeners.delete(l);
    },
    () => hover,
  );
}

/** The pointer is on a path: show its card after a moment. */
export function hoverPath(path: string, x: number, y: number, from?: string | null) {
  if (getState().prefs.previewOnHover === false) return;
  if (hideTimer) clearTimeout(hideTimer);
  if (showTimer) clearTimeout(showTimer);
  if (hover?.path === path) return;
  showTimer = setTimeout(() => setHover({ path, x, y, from }), hover ? 0 : SHOW_MS);
}

/** The pointer left the path: hide the card, unless it went onto the card. */
export function leavePath() {
  if (showTimer) clearTimeout(showTimer);
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => !overCard && setHover(null), HIDE_MS);
}

export function cardPointer(inside: boolean) {
  overCard = inside;
  if (inside && hideTimer) clearTimeout(hideTimer);
  if (!inside) leavePath();
}

export function hideCard() {
  if (showTimer) clearTimeout(showTimer);
  overCard = false;
  setHover(null);
}

// ---- the browser preview's stand-ins ----

function demoText(path: string): string {
  if (kindOf(path) !== "markdown") return `// ${baseName(path)}\n`;
  return `# Checkout redesign

A single-page checkout with the order summary pinned on the right.

## What changed

- **Shipping and payment on one page**, so nobody loses their place.
- **Express pay first**: Apple Pay and Shop Pay above the card form.
- **Inline validation**: errors appear as you leave a field, not on submit.

| Step | Before | After |
|---|---|---|
| Pages | 3 | 1 |
| Fields | 14 | 9 |

> Mockup: \`mockups/checkout.html\`
`;
}

export const DEMO_HTML = `<!doctype html><html><head><style>
body{margin:0;font:15px system-ui;background:#f6f7fb;color:#1b2233}
header{background:#3d5bd9;color:#fff;padding:18px 28px;font-weight:600;font-size:18px}
main{display:grid;grid-template-columns:1fr 320px;gap:24px;padding:28px}
.card{background:#fff;border-radius:12px;padding:20px;box-shadow:0 1px 3px #0001}
.btn{background:#1b2233;color:#fff;border-radius:8px;padding:12px;text-align:center;margin-top:12px}
.row{display:flex;justify-content:space-between;margin:8px 0}
input{display:block;width:100%;box-sizing:border-box;margin:8px 0 14px;padding:10px;border:1px solid #d5d9e4;border-radius:8px}
@media(max-width:740px){main{grid-template-columns:minmax(0,1fr);gap:14px;padding:16px}.card{padding:18px}}
</style></head><body><header>Storefront · Checkout</header><main>
<div class="card"><b>Contact</b><input placeholder="Email"><b>Shipping</b><input placeholder="Address"><input placeholder="City"><b>Payment</b><input placeholder="Card number"><div class="btn">Pay $128.00</div></div>
<div class="card"><b>Order</b><div class="row"><span>Linen shirt</span><span>$88</span></div><div class="row"><span>Canvas tote</span><span>$32</span></div><div class="row"><span>Shipping</span><span>$8</span></div><hr><div class="row"><b>Total</b><b>$128</b></div></div>
</main></body></html>`;
