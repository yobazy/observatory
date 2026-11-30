// The in-app browser's tab in the preview: its toolbar, the page, find in
// page, and the console drawer. The page itself is a second webview laid over
// this one (browser.rs), so this keeps it where the page area is, and hides
// it, frozen as a picture, while a menu or dialog would be under it.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isPreview } from "../nebula/client";
import { flash, getState, useAppState } from "../nebula/store";
import {
  browserLogs,
  clearBrowserLogs,
  goTo,
  markNavSent,
  navSent,
  openExternal,
  patchBrowser,
  sendErrors,
  type BrowserPage,
} from "../nebula/browser";
import { addressOf, overlaps, pageKey, prettyUrl, problems, type Box, type LogEntry } from "../nebula/browserText";
import { recipients, type Target } from "../nebula/comments";
import { DEMO_HTML, type PreviewFile } from "../nebula/preview";
import type { Spot } from "./Comments";
import { CameraGlyph, markUp } from "./Markup";

export const WIDTHS = [
  { id: "phone", label: "Phone", px: 390 },
  { id: "tablet", label: "Tablet", px: 820 },
  { id: "full", label: "Full", px: 0 },
] as const;
export type Width = (typeof WIDTHS)[number]["id"];

const ZOOMS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

/** Anything drawn over the app that the page, drawn above the app, would hide. */
const OVERLAYS =
  ".scrim, .gate, .welcome, .notice, .menu, [role='menu'], [role='dialog'], [role='listbox'], .fpv-card, .files-panel, .comment-box, .palette";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The tab's name: the page's title, else where it is. */
export function browserTabName(page: BrowserPage | null): string {
  if (!page) return "Browser";
  return page.title || prettyUrl(page.url);
}

export function GlobeGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden className="globe-glyph">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M1.8 8h12.4M8 1.8c-2.2 2.4-2.2 10 0 12.4M8 1.8c2.2 2.4 2.2 10 0 12.4" fill="none" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  );
}

interface Props {
  file: PreviewFile;
  commenting: boolean;
  onPick: (target: Target, spot: Spot) => void;
  onEscape: () => void;
}

/** Whether a menu, dialog or card is over `box` right now. */
function coveredAt(box: Box): boolean {
  for (const el of document.querySelectorAll<HTMLElement>(OVERLAYS)) {
    const r = el.getBoundingClientRect();
    if (r.width && r.height && overlaps(box, { x: r.left, y: r.top, w: r.width, h: r.height })) return true;
  }
  return false;
}

/** Keep the page webview over `stage`: its place, and whether it shows. A
 *  menu or dialog over it turns it into a picture first, so nothing jumps. */
function usePlacement(stage: React.RefObject<HTMLDivElement | null>, page: BrowserPage, shown: boolean) {
  const [frozen, setFrozen] = useState<string | null>(null);
  const last = useRef("");
  const covering = useRef(false);
  const freezing = useRef<Promise<void> | null>(null);
  // A new picture replaces the old one's blob, which goes.
  const freeze = useCallback((url: string | null) => {
    setFrozen((old) => {
      if (old && old !== url) URL.revokeObjectURL(old);
      return url;
    });
  }, []);

  const place = useCallback(async () => {
    const el = stage.current;
    if (!el || isPreview()) return;
    const r = el.getBoundingClientRect();
    const bounds = { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    const covered = shown && coveredAt(bounds);
    const visible = shown && !covered && r.width > 0 && r.height > 0;
    if (covered && !covering.current) {
      // Freeze it as it is, then hide the live page under the picture.
      covering.current = true;
      freezing.current = Promise.race([
        invoke<ArrayBuffer>("snapshot", { label: "browser", rect: null }).catch(() => null),
        new Promise<null>((done) => setTimeout(() => done(null), 160)),
      ]).then((png) => {
        if (png && covering.current) freeze(URL.createObjectURL(new Blob([png], { type: "image/png" })));
        freezing.current = null;
      });
    } else if (!covered && covering.current) {
      covering.current = false;
    }
    if (freezing.current) await freezing.current;
    const key = JSON.stringify({ bounds, visible });
    if (key === last.current) return;
    last.current = key;
    await invoke("browser_place", { bounds, visible }).catch(() => {});
    // Live again: drop the picture once the page is back over it.
    if (visible) setTimeout(() => !covering.current && freeze(null), 60);
  }, [stage, shown, freeze]);

  // Going somewhere: the first time makes the webview.
  useEffect(() => {
    const el = stage.current;
    if (!el || isPreview() || navSent() === page.nav) return;
    markNavSent(page.nav);
    const r = el.getBoundingClientRect();
    const bounds = { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    last.current = JSON.stringify({ bounds, visible: true });
    invoke("browser_open", { url: page.target, bounds })
      .then(() => place())
      .catch((e) => flash(`Couldn't open ${page.target}: ${errText(e)}`, 6000));
  }, [page.nav, page.target, stage, place]);

  // Follow the page area as the window and the panes around it change, and
  // anything opening over it.
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    let frame = 0;
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => void place());
    };
    soon();
    const sizes = new ResizeObserver(soon);
    sizes.observe(el);
    sizes.observe(document.body);
    const dom = new MutationObserver(soon);
    dom.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", soon);
    // Panes slide; a slow check catches what no observer sees.
    const slow = setInterval(soon, 700);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      dom.disconnect();
      window.removeEventListener("resize", soon);
      clearInterval(slow);
    };
  }, [stage, place]);

  // Out of sight when this tab isn't: another file in front, the preview closed.
  useEffect(
    () => () => {
      last.current = "";
      freeze(null);
      if (!isPreview()) void invoke("browser_place", { bounds: { x: 0, y: 0, w: 1, h: 1 }, visible: false }).catch(() => {});
    },
    [],
  );
  return frozen;
}

/** The page's load and title, as browser.rs reports them. */
function usePageEvents() {
  useEffect(() => {
    if (isPreview()) return;
    const off = [
      listen<{ url: string; loading: boolean }>("browser-load", (e) =>
        patchBrowser({ url: e.payload.url, loading: e.payload.loading, ...(e.payload.loading ? { errors: 0, warnings: 0 } : {}) }),
      ),
      listen<string>("browser-title", (e) => patchBrowser({ title: e.payload })),
    ];
    return () => off.forEach((p) => void p.then((f) => f()));
  }, []);
}

/** Drain what the page said a few times a second: the error count, and
 *  comment mode's picks. */
function usePoll(onEvent: (e: Record<string, unknown>) => void, quick: boolean) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  // Picks want an answer at once; the error count can wait a second.
  const pace = useRef(quick);
  pace.current = quick;
  useEffect(() => {
    if (isPreview()) {
      patchBrowser({ errors: 2, warnings: 1, loading: false });
      return;
    }
    let live = true;
    const tick = async () => {
      while (live) {
        try {
          const got = await invoke<{ events: Record<string, unknown>[]; errors: number; warnings: number }>("browser_poll");
          const b = getState().browser;
          if (b && (b.errors !== got.errors || b.warnings !== got.warnings)) patchBrowser({ errors: got.errors, warnings: got.warnings });
          for (const e of got.events) {
            try {
              handler.current(e);
            } catch {
              // One odd event doesn't drop the rest.
            }
          }
        } catch {
          // Not open yet, or mid-load.
        }
        await new Promise((r) => setTimeout(r, pace.current ? 300 : 1000));
      }
    };
    void tick();
    return () => {
      live = false;
    };
  }, []);
}

export function BrowserView({ file, commenting, onPick, onEscape }: Props) {
  const state = useAppState();
  const page = state.browser;
  const [width, setWidth] = useState<Width>("full");
  const zoom = page?.zoom ?? 1;
  const [finding, setFinding] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const shown = state.view === "sessions";
  usePageEvents();

  const key = page ? pageKey(page.url) : "";
  const pins = JSON.stringify((state.comments[key] ?? []).map((c, i) => ({ n: i + 1, selector: c.target.selector, sent: c.sent })));
  useEffect(() => {
    if (!isPreview() && page) void invoke("browser_comment", { on: commenting, pins: JSON.parse(pins) }).catch(() => {});
  }, [commenting, pins, page?.url, page?.loading]);

  usePoll((e) => {
    // Only while commenting, and only the shape pick.js sends: the page
    // could post these itself.
    if (!commenting) return;
    if (e.type === "escape") onEscape();
    else if (e.type === "pick" && stage.current) {
      const rect = e.rect as { x: number; y: number; width: number; height: number } | undefined;
      if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return;
      const at = stage.current.getBoundingClientRect();
      onPick(
        { selector: String(e.selector), tag: String(e.tag), text: String(e.text) },
        { x: at.left + rect.x * zoom, y: at.top + rect.y * zoom, w: rect.width * zoom, h: rect.height * zoom },
      );
    }
  }, commenting);

  const setZoomTo = (z: number) => {
    patchBrowser({ zoom: z });
    if (!isPreview()) void invoke("browser_zoom", { scale: z }).catch(() => {});
  };
  const zoomStep = (by: number) => {
    const at = ZOOMS.findIndex((z) => z >= zoom - 0.001);
    setZoomTo(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (at < 0 ? ZOOMS.length - 1 : at) + by))]);
  };

  if (!page) return null;
  const px = WIDTHS.find((w) => w.id === width)!.px;

  return (
    <div
      className="browser"
      onKeyDown={(e) => {
        if (e.metaKey && e.key === "f") {
          e.preventDefault();
          e.stopPropagation();
          setFinding(true);
        } else if (e.metaKey && (e.key === "=" || e.key === "+" || e.key === "-" || e.key === "0")) {
          // The page's zoom here, not the terminal's text.
          e.preventDefault();
          e.stopPropagation();
          if (e.key === "0") setZoomTo(1);
          else zoomStep(e.key === "-" ? -1 : 1);
        } else if (e.metaKey && e.key === "r") {
          e.preventDefault();
          void go("reload");
        }
      }}
    >
      <Toolbar
        page={page}
        width={width}
        onWidth={setWidth}
        zoom={zoom}
        onZoom={zoomStep}
        onZoomReset={() => setZoomTo(1)}
        onFind={() => setFinding((f) => !f)}
        drawer={drawer}
        onDrawer={() => setDrawer((d) => !d)}
      />
      {finding && <FindBar onClose={() => setFinding(false)} />}
      <div className="browser-stage">
        <BrowserViewport stageRef={stage} page={page} shown={shown} width={px} />
      </div>
      {drawer && <ConsoleDrawer file={file} page={page} onClose={() => setDrawer(false)} />}
    </div>
  );
}

function BrowserViewport({
  stageRef,
  page,
  shown,
  width,
}: {
  stageRef: React.RefObject<HTMLDivElement | null>;
  page: BrowserPage;
  shown: boolean;
  width: number;
}) {
  const frozen = usePlacement(stageRef, page, shown);
  return (
    <div ref={stageRef} className={`browser-page${width ? " is-framed" : ""}`} style={width ? { width } : undefined}>
      {isPreview() ? (
        // The browser preview has no second webview: a frame stands in.
        <iframe className="browser-demo" title={page.title || page.url} srcDoc={DEMO_HTML} sandbox="allow-scripts" />
      ) : frozen ? (
        <img className="browser-frozen" src={frozen} alt="" draggable={false} />
      ) : (
        <span className="browser-under">{page.loading ? "Loading…" : ""}</span>
      )}
    </div>
  );
}

async function go(to: "back" | "forward" | "reload" | "stop") {
  if (isPreview()) return;
  await invoke("browser_go", { to }).catch((e) => flash(errText(e)));
}

function Toolbar({
  page,
  width,
  onWidth,
  zoom,
  onZoom,
  onZoomReset,
  onFind,
  drawer,
  onDrawer,
}: {
  page: BrowserPage;
  width: Width;
  onWidth: (w: Width) => void;
  zoom: number;
  onZoom: (by: number) => void;
  onZoomReset: () => void;
  onFind: () => void;
  drawer: boolean;
  onDrawer: () => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? page.url;
  const problemsN = page.errors;
  return (
    <div className="browser-bar" role="toolbar" aria-label="Browser">
      <div className="browser-nav">
        <button className="icon-btn" onClick={() => void go("back")} aria-label="Back" title="Back">
          <Chevron dir="left" />
        </button>
        <button className="icon-btn" onClick={() => void go("forward")} aria-label="Forward" title="Forward">
          <Chevron dir="right" />
        </button>
        <button
          className="icon-btn"
          onClick={() => void go(page.loading ? "stop" : "reload")}
          aria-label={page.loading ? "Stop" : "Reload"}
          title={page.loading ? "Stop" : "Reload (⌘R)"}
        >
          {page.loading ? "×" : "↻"}
        </button>
      </div>
      <form
        className={`browser-address${page.loading ? " is-loading" : ""}`}
        onSubmit={(e) => {
          e.preventDefault();
          const url = addressOf(shown);
          setTyped(null);
          (e.currentTarget.elements[0] as HTMLInputElement).blur();
          if (url) goTo(url);
        }}
      >
        <input
          value={shown}
          onChange={(e) => setTyped(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => setTyped(null)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && typed !== null) {
              e.stopPropagation();
              setTyped(null);
              e.currentTarget.blur();
            }
          }}
          spellCheck={false}
          aria-label="Address"
        />
      </form>
      <div className="segmented segmented-sm" role="radiogroup" aria-label="Width">
        {WIDTHS.map((w) => (
          <button key={w.id} role="radio" aria-checked={width === w.id} className={width === w.id ? "is-on" : ""} onClick={() => onWidth(w.id)}>
            {w.label}
          </button>
        ))}
      </div>
      <div className="browser-zoom" aria-label="Zoom">
        <button className="icon-btn" onClick={() => onZoom(-1)} aria-label="Zoom out" title="Zoom out (⌘−)">
          −
        </button>
        <button className="browser-zoom-pct" onClick={onZoomReset} title="Actual size (⌘0)">
          {Math.round(zoom * 100)}%
        </button>
        <button className="icon-btn" onClick={() => onZoom(1)} aria-label="Zoom in" title="Zoom in (⌘+)">
          +
        </button>
      </div>
      <button
        className="icon-btn"
        onClick={() => void markUp("browser", `the page at ${page.url}`, getState().preview?.files.find((f) => f.kind === "web")?.from)}
        aria-label="Mark up a screenshot"
        title="Take a screenshot, mark it up, send it to the agent"
      >
        <CameraGlyph />
      </button>
      <button className="icon-btn" onClick={onFind} aria-label="Find in page" title="Find in page (⌘F)">
        <SearchGlyph />
      </button>
      <button
        className={`browser-console-btn${problemsN ? " has-errors" : ""}${drawer ? " is-on" : ""}`}
        onClick={onDrawer}
        aria-pressed={drawer}
        title={problemsN ? "What went wrong on the page" : "The page's console"}
      >
        {problemsN ? (
          <>
            <span className="browser-err-dot" aria-hidden />
            {problemsN} {problemsN === 1 ? "error" : "errors"}
          </>
        ) : (
          "Console"
        )}
      </button>
      <button className="icon-btn" onClick={() => void openExternal(page.url)} aria-label="Open in your browser" title="Open in your browser">
        ↗
      </button>
    </div>
  );
}

function FindBar({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const [result, setResult] = useState<{ found: boolean; count: number } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  const find = async (back = false, query = q) => {
    if (isPreview()) return setResult({ found: !!query, count: query ? 3 : 0 });
    try {
      setResult(await invoke<{ found: boolean; count: number }>("browser_find", { query, back }));
    } catch {
      setResult(null);
    }
  };
  return (
    <div className="browser-find" role="search">
      <SearchGlyph />
      <input
        ref={field}
        value={q}
        placeholder="Find in page"
        spellCheck={false}
        onChange={(e) => {
          setQ(e.target.value);
          void find(false, e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void find(e.shiftKey);
          } else if (e.key === "Escape") {
            e.stopPropagation();
            void find(false, "");
            onClose();
          }
        }}
        aria-label="Find in page"
      />
      <span className="browser-find-n">{q ? (result?.count ? `${result.count} found` : "Not found") : ""}</span>
      <button className="icon-btn" onClick={() => void find(true)} aria-label="Previous match" title="Previous (⇧↩)" disabled={!result?.count}>
        <Chevron dir="up" />
      </button>
      <button className="icon-btn" onClick={() => void find(false)} aria-label="Next match" title="Next (↩)" disabled={!result?.count}>
        <Chevron dir="down" />
      </button>
      <button
        className="icon-btn"
        onClick={() => {
          void find(false, "");
          onClose();
        }}
        aria-label="Close find"
        title="Close (Esc)"
      >
        ×
      </button>
    </div>
  );
}

const LEVEL_LABEL: Record<string, string> = { error: "Error", warn: "Warning", info: "Info", log: "Log", debug: "Debug" };

/** What the page said: errors first in mind, and Send to the agent. */
function ConsoleDrawer({ file, page, onClose }: { file: PreviewFile; page: BrowserPage; onClose: () => void }) {
  const state = useAppState();
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [all, setAll] = useState(false);
  const [warnings, setWarnings] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const who = useMemo(() => recipients(file.from), [file.from, state.agents, state.selectedSession]);
  const [to, setTo] = useState<string | null>(null);
  const agent = who.find((a) => a.id === to) ?? who[0];

  useEffect(() => {
    let live = true;
    browserLogs()
      .then((l) => live && setLogs(l))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [page.errors, page.warnings, page.url]);

  const shown = all ? logs : logs.filter((l) => l.level === "error" || l.level === "warn");
  const toSend = problems(logs, warnings).length;
  return (
    <section className="browser-console" aria-label="Console">
      <header className="browser-console-head">
        <div className="segmented segmented-sm" role="radiogroup" aria-label="Show">
          <button role="radio" aria-checked={!all} className={!all ? "is-on" : ""} onClick={() => setAll(false)}>
            Problems
          </button>
          <button role="radio" aria-checked={all} className={all ? "is-on" : ""} onClick={() => setAll(true)}>
            Everything
          </button>
        </div>
        <span className="hint">Since the page loaded</span>
        <button className="link-btn" onClick={() => void clearBrowserLogs().then(() => setLogs([]))}>
          Clear
        </button>
        <button className="icon-btn" onClick={onClose} aria-label="Close console" title="Close">
          ×
        </button>
      </header>
      <ol className="browser-logs">
        {shown.length === 0 && <li className="browser-logs-empty">{all ? "The page hasn't said anything." : "No errors or warnings."}</li>}
        {shown.map((l, i) => {
          const [first, ...rest] = l.text.split("\n");
          return (
            <li key={`${l.at}-${i}`} className={`browser-log is-${l.level}`}>
              <button className="browser-log-line" onClick={() => setOpen(open === i ? null : i)} aria-expanded={rest.length ? open === i : undefined}>
                <span className="browser-log-level">{l.kind === "network" ? "Network" : l.kind === "exception" ? "Uncaught" : LEVEL_LABEL[l.level]}</span>
                <span className="browser-log-text">{first}</span>
                <time className="browser-log-at">{new Date(l.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}</time>
              </button>
              {open === i && (rest.length > 0 || l.source) && (
                <pre className="browser-log-more">{[l.source && `at ${l.source}`, ...rest].filter(Boolean).join("\n")}</pre>
              )}
            </li>
          );
        })}
      </ol>
      <footer className="browser-console-foot">
        {who.length > 0 ? (
          <label className="comment-to">
            To
            <select value={agent?.id ?? ""} onChange={(e) => setTo(e.target.value)}>
              {who.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.id === file.from ? " (started it)" : ""}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="hint">No task in this project to send to.</span>
        )}
        <label className="browser-warn-toggle">
          <input type="checkbox" checked={warnings} onChange={(e) => setWarnings(e.target.checked)} /> Warnings too
        </label>
        <button
          className="btn btn-sm btn-primary"
          disabled={!agent || !toSend || busy}
          onClick={async () => {
            if (!agent) return;
            setBusy(true);
            try {
              await sendErrors(agent, warnings);
            } finally {
              setBusy(false);
            }
          }}
        >
          {toSend ? `Send ${toSend} to the agent` : "Nothing to send"}
        </button>
      </footer>
    </section>
  );
}

function Chevron({ dir }: { dir: "left" | "right" | "up" | "down" }) {
  const rot = { left: 0, right: 180, up: 90, down: 270 }[dir];
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden style={{ transform: `rotate(${rot}deg)` }}>
      <path d="M10 3.5 5.5 8 10 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SearchGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      <circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="m10.5 10.5 3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
