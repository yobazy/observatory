// A tab of the in-app browser, in the preview: its toolbar, the page, find
// in page, and the console drawer. The page itself is a second webview laid over
// this one (browser.rs), so this keeps it where the page area is, and hides
// it, frozen as a picture, while a menu or dialog would be under it.
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../nebula/client";
import { flash, getState, useAppState } from "../nebula/store";
import {
  browserLogs,
  clearBrowserLogs,
  goTo,
  labelOf,
  markNavSent,
  navSent,
  openExternal,
  openHere,
  patchTab,
  sendErrors,
  type BrowserPage,
  type BrowserTab,
} from "../nebula/browser";
import { addressOf, pageKey, prettyUrl, problems, type LogEntry } from "../nebula/browserText";
import { recipients, type Target } from "../nebula/comments";
import { DEMO_HTML } from "../nebula/preview";
import type { Spot } from "./Comments";
import { CameraGlyph, markUp } from "./Markup";
import { useDesign } from "./Design";
import { pickTarget, sanitizePick } from "../nebula/pickPayload";
import { overScale, pickSpot, stageFor } from "../nebula/appSize";
import { appZoom } from "../nebula/appZoom";
import { useAppZoom } from "./useAppZoom";
import { useNativeView } from "./nativeView";

/** The screens a page can be seen at, an iPhone's and an iPad's. A pane
 *  shorter than the screen cuts it to fit (styles.css). */
export const SCREENS = [
  { id: "phone", label: "Phone", size: { width: 390, height: 844 } },
  { id: "tablet", label: "Tablet", size: { width: 820, height: 1180 } },
  { id: "full", label: "Full", size: undefined },
] as const;
export type Screen = (typeof SCREENS)[number]["id"];
export type ScreenSize = (typeof SCREENS)[number]["size"];

export const sizeOf = (id: Screen): ScreenSize => SCREENS.find((s) => s.id === id)!.size;

const ZOOMS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The tab's name: the page's title, else where it is. */
export function browserTabName(page: BrowserPage): string {
  return page.title || prettyUrl(page.url) || "New tab";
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
  file: BrowserTab;
  commenting: boolean;
  onPick: (target: Target, spot: Spot) => void;
  onEscape: () => void;
}

/** Keep the tab's webview over `stage`, and open it on a new address. */
function usePlacement(stage: React.RefObject<HTMLDivElement | null>, label: string, page: BrowserPage, shown: boolean) {
  return useNativeView(stage, {
    label,
    place: "browser_place",
    args: { tab: label },
    shown,
    nav: page.nav,
    open: (bounds) => {
      if (navSent(label) === page.nav) return null;
      markNavSent(label, page.nav);
      return invoke("browser_open", { tab: label, url: page.target, bounds }).catch((e) =>
        flash(`Couldn't open ${page.target}: ${errText(e)}`, 6000),
      );
    },
  });
}

/** Drain what the page said a few times a second: the error count, and
 *  comment mode's picks. */
function usePoll(tab: BrowserTab, onEvent: (e: Record<string, unknown>) => void, quick: boolean) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  // Picks want an answer at once; the error count can wait a second.
  const pace = useRef(quick);
  pace.current = quick;
  const { path } = tab;
  const open = !!tab.page.target;
  useEffect(() => {
    if (!open) return;
    if (isPreview()) {
      patchTab(path, { errors: 2, warnings: 1, loading: false });
      return;
    }
    let live = true;
    const tick = async () => {
      while (live) {
        try {
          const got = await invoke<{ url?: string; events: Record<string, unknown>[]; errors: number; warnings: number }>("browser_poll", { tab: labelOf({ path }) });
          const b = getState().preview?.files.find((f) => f.path === path)?.page;
          if (!live) return;
          if (b && !b.loading && got.url && got.url !== b.url) patchTab(path, { url: got.url });
          if (b && (b.errors !== got.errors || b.warnings !== got.warnings)) patchTab(path, { errors: got.errors, warnings: got.warnings });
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
  }, [path, open]);
}

/** The tab in front. Each mounts afresh (Preview.tsx keys it). */
export function BrowserView({ file, commenting, onPick, onEscape }: Props) {
  const state = useAppState();
  const { page } = file;
  const tab = labelOf(file);
  const [screen, setScreen] = useState<Screen>("full");
  const { zoom } = page;
  const [finding, setFinding] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const shown = state.view === "sessions";

  const design = useDesign(file, commenting);
  const key = pageKey(page.url);
  const pins = JSON.stringify((state.comments[key] ?? []).map((c, i) => ({ n: i + 1, selector: c.target.selector })));
  useEffect(() => {
    if (!isPreview() && page.url) void invoke("browser_comment", { tab, on: commenting, pins: design.open && !commenting ? [] : JSON.parse(pins) }).catch(() => {});
  }, [commenting, pins, tab, page.url, page.loading, design.open]);

  usePoll(file, (e) => {
    // Only while commenting, and only the shape pick.js sends: the page
    // could post these itself.
    if ((e.type === "design-change" || e.type === "design-target") && design.open) design.receive(e);
    if (!commenting) return;
    if (e.type === "escape") onEscape();
    else if (e.type === "pick" && stage.current) {
      const rect = e.rect as { x: number; y: number; width: number; height: number } | undefined;
      if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return;
      const at = stage.current.getBoundingClientRect();
      onPick(
        { ...pickTarget(e), pick: sanitizePick(e) },
        pickSpot(rect, at, overScale(appZoom(), zoom)),
      );
    }
  }, commenting || design.open);

  const setZoomTo = (z: number) => {
    patchTab(file.path, { zoom: z });
    if (!isPreview()) void invoke("browser_zoom", { tab, scale: z }).catch(() => {});
  };
  const zoomStep = (by: number) => {
    const at = ZOOMS.findIndex((z) => z >= zoom - 0.001);
    setZoomTo(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (at < 0 ? ZOOMS.length - 1 : at) + by))]);
  };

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
          void go(tab, "reload");
        }
      }}
    >
      <Toolbar
        file={file}
        screen={screen}
        design={design.open && !commenting}
        toggleDesign={() => { if (commenting) onEscape(); if (!commenting || !design.open) design.toggle(); }}
        onScreen={setScreen}
        zoom={zoom}
        onZoom={zoomStep}
        onZoomReset={() => setZoomTo(1)}
        onFind={() => setFinding((f) => !f)}
        drawer={drawer}
        onDrawer={() => setDrawer((d) => !d)}
      />
      {design.panel}
      {finding && <FindBar tab={tab} onClose={() => setFinding(false)} />}
      <div className="browser-stage">
        {page.target ? (
          <BrowserViewport stageRef={stage} label={tab} page={page} shown={shown} size={sizeOf(screen)} />
        ) : (
          <NewTab file={file} />
        )}
      </div>
      {drawer && <ConsoleDrawer file={file} onClose={() => setDrawer(false)} />}
    </div>
  );
}

function BrowserViewport({
  stageRef,
  label,
  page,
  shown,
  size,
}: {
  stageRef: React.RefObject<HTMLDivElement | null>;
  label: string;
  page: BrowserPage;
  shown: boolean;
  size: ScreenSize;
}) {
  const frozen = usePlacement(stageRef, label, page, shown);
  const stage = stageFor(size, useAppZoom());
  return (
    <div ref={stageRef} className={`browser-page${size ? " is-framed" : ""}`} style={stage}>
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

/** An empty tab: the dev servers running now, a click from open. */
function NewTab({ file }: { file: BrowserTab }) {
  const { agentUrls, agents } = useAppState();
  const live = Object.entries(agentUrls).flatMap(([id, rows]) => rows.filter((r) => r.live).map((r) => ({ id, url: r.url })));
  const servers = live.filter((r, i) => live.findIndex((x) => x.url === r.url) === i);
  return (
    <div className="browser-new">
      <p>{servers.length ? "Type an address above, or open a dev server:" : "Type an address above. 5173 alone is localhost:5173."}</p>
      {servers.map((r) => (
        <button key={r.url} className="btn btn-sm" onClick={() => openHere(r.url, r.id, file.path)}>
          <span className="live-dot" aria-hidden /> {prettyUrl(r.url)}
          {agents[r.id] && <small>{agents[r.id].name}</small>}
        </button>
      ))}
    </div>
  );
}

async function go(tab: string, to: "back" | "forward" | "reload" | "stop") {
  if (isPreview()) return;
  await invoke("browser_go", { tab, to }).catch((e) => flash(errText(e)));
}

function Toolbar({
  file,
  screen,
  design,
  toggleDesign,
  onScreen,
  zoom,
  onZoom,
  onZoomReset,
  onFind,
  drawer,
  onDrawer,
}: {
  file: BrowserTab;
  screen: Screen;
  design: boolean;
  toggleDesign: () => void;
  onScreen: (s: Screen) => void;
  zoom: number;
  onZoom: (by: number) => void;
  onZoomReset: () => void;
  onFind: () => void;
  drawer: boolean;
  onDrawer: () => void;
}) {
  const { page } = file;
  const tab = labelOf(file);
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? page.url;
  const problemsN = page.errors;
  return (
    <div className="browser-bar" role="toolbar" aria-label="Browser">
      <div className="browser-nav">
        <button className="icon-btn" onClick={() => void go(tab, "back")} aria-label="Back" title="Back">
          <Chevron dir="left" />
        </button>
        <button className="icon-btn" onClick={() => void go(tab, "forward")} aria-label="Forward" title="Forward">
          <Chevron dir="right" />
        </button>
        <button
          className="icon-btn"
          onClick={() => void go(tab, page.loading ? "stop" : "reload")}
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
          if (url) goTo(file.path, url);
        }}
      >
        <input
          value={shown}
          autoFocus={!page.target}
          placeholder="Address"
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
      <div className="segmented segmented-sm" role="radiogroup" aria-label="Screen size">
        {SCREENS.map((s) => (
          <button key={s.id} role="radio" aria-checked={screen === s.id} className={screen === s.id ? "is-on" : ""} onClick={() => onScreen(s.id)}>
            {s.label}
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
      {page.url && !isPreview() && <button className={`btn btn-sm${design ? " btn-primary" : ""}`}
        aria-pressed={design} onClick={toggleDesign} title="Edit and compare page drafts">Design</button>}
      <button
        className="icon-btn"
        onClick={() => void markUp(tab, `the page at ${page.url}`, file.from)}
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

function FindBar({ tab, onClose }: { tab: string; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [result, setResult] = useState<{ found: boolean; count: number } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  const find = async (back = false, query = q) => {
    if (isPreview()) return setResult({ found: !!query, count: query ? 3 : 0 });
    try {
      setResult(await invoke<{ found: boolean; count: number }>("browser_find", { tab, query, back }));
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
function ConsoleDrawer({ file, onClose }: { file: BrowserTab; onClose: () => void }) {
  const { page } = file;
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
    browserLogs(file)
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
        <button className="link-btn" onClick={() => void clearBrowserLogs(file).then(() => setLogs([]))}>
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
              await sendErrors(file, agent, warnings);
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
