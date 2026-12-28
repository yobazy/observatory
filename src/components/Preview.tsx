import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { marked } from "marked";
import { docBody } from "../nebula/safeHtml";
import { isPreview, IS_WEB } from "../nebula/client";
import { isTab, newTab, openLink } from "../nebula/browser";
import { fileKey } from "../nebula/readerFileTabs";
import { openInApp } from "../nebula/openInApp";
import { flash, flashSetting, useAppState } from "../nebula/store";
import {
  baseName,
  closePreview,
  closePreviewFile,
  dirName,
  openPreview,
  previewUrl, besideThread, useRev,
  showPreviewFile,
  type PreviewFile,
} from "../nebula/preview";
import { currentEditor } from "./Editor";
import { ContextMenu } from "./Menu";
import { CommentBox, CommentPanel, type Spot } from "./Comments";
import type { Target } from "../nebula/comments";
import { fitTables } from "../nebula/tablecols";
import { PdfView } from "./PdfView";
import { HtmlView } from "./HtmlView";
import { CsvView } from "./CsvView";
import { drawDiagrams } from "../nebula/mermaid";
import { BrowserView, browserTabName, GlobeGlyph, SCREENS, sizeOf, type Screen, type ScreenSize } from "./Browser";
import { pageKey } from "../nebula/browserText";
import { CameraGlyph, markUp } from "./Markup";
import { TextView, useText } from "./PreviewText";
import { ImageView } from "./PreviewPicture";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The files open in the preview, over the terminal or beside it. */
export function PreviewPane({ docked = false }: { docked?: boolean }) {
  const { preview, prefs } = useAppState();
  const beside = docked || besideThread(preview, prefs.previewPlacement);
  const root = useRef<HTMLElement>(null);
  const [screen, setScreen] = useState<Screen>("full");
  const file = preview ? preview.files[preview.active] : undefined;
  const [commenting, setCommenting] = useState(false);
  const [picked, setPicked] = useState<{ target: Target; spot: Spot } | null>(null);
  const web = isTab(file);
  const canComment = file?.kind === "html" || file?.kind === "markdown" || file?.kind === "image" || web;
  // A live page's comments are filed under the page, not the tab.
  const commentPath = web ? pageKey(file.page.url) : file?.path ?? "";
  const onPick = useCallback((target: Target, spot: Spot) => setPicked({ target, spot }), []);
  const stopCommenting = useCallback(() => {
    setPicked(null);
    setCommenting(false);
  }, []);
  // A different file starts out of comment mode.
  useEffect(() => stopCommenting(), [file?.path, stopCommenting]);

  // Over the terminal, the keyboard comes here, so Esc closes the preview
  // rather than reaching the agent (where it would interrupt the turn).
  useEffect(() => {
    if (!beside) root.current?.focus();
  }, [beside, !!preview]);

  // Live reload: the agent rewriting the file shows at once.
  const [rev, reload] = useRev(web ? undefined : file);

  if (!preview || !file) return null;

  // Round from the last file to the first.
  const n = preview.files.length;
  const steps = { at: preview.active, n, go: (by: number) => showPreviewFile((preview.active + by + n) % n) };
  const close = () => {
    closePreview();
    // Back to the agent, with the keyboard where it was.
    document.querySelector<HTMLElement>(".self-term .xterm-helper-textarea")?.focus();
  };

  return (
    <section
      ref={root}
      className={`fpv${beside ? " is-beside" : " is-over"}`}
      aria-label="Preview"
      tabIndex={-1}
      onKeyDown={(e) => {
        const typing = (e.target as HTMLElement).closest("textarea, input, select");
        if (e.key === "Escape") {
          e.stopPropagation();
          // One step at a time: the comment box, then comment mode, then the preview.
          if (picked) setPicked(null);
          else if (commenting) stopCommenting();
          else close();
        } else if (
          (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
          !typing &&
          !(e.target as HTMLElement).closest("video") &&
          !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey &&
          n > 1
        ) {
          // ← and → step through the open files.
          e.preventDefault();
          steps.go(e.key === "ArrowRight" ? 1 : -1);
        } else if (e.key === "c" && !typing && !e.metaKey && !e.ctrlKey && canComment) {
          setCommenting((c) => !c);
          setPicked(null);
        }
      }}
    >
      <header className="fpv-head top-band" data-tauri-drag-region>
        <div className="fpv-tabs" role="tablist" data-tauri-drag-region>
          {preview.files.map((f, i) => {
            const name = isTab(f) ? browserTabName(f.page) : baseName(f.path);
            return (
            <div
              key={fileKey(f)}
              className={`fpv-tab${i === preview.active ? " is-on" : ""}`}
              title={isTab(f) ? f.page.url || name : f.path}
              // The middle button closes a tab, as in a browser.
              onAuxClick={(e) => e.button === 1 && closePreviewFile(i)}
              ref={i === preview.active ? (el) => el?.scrollIntoView({ block: "nearest", inline: "nearest" }) : undefined}
            >
              <button role="tab" aria-selected={i === preview.active} onClick={() => showPreviewFile(i)}>
                {f.kind === "web" && <GlobeGlyph />}
                <span className="fpv-tab-name">{name}</span>
              </button>
              <button
                className="fpv-tab-x"
                aria-label={`Close ${name}`}
                onClick={() => closePreviewFile(i)}
              >
                ×
              </button>
            </div>
            );
          })}
          {!IS_WEB && (
            <button className="icon-btn fpv-tab-new" onClick={() => newTab("", file.from)} aria-label="New browser tab" title="New browser tab">
              +
            </button>
          )}
        </div>
        <div className="fpv-actions">
          {canComment && (
            <button
              className={`btn btn-sm${commenting ? " btn-primary" : ""}`}
              aria-pressed={commenting}
              onClick={() => (commenting ? stopCommenting() : setCommenting(true))}
              title={
                commenting
                  ? "Stop commenting (C)"
                  : file.kind === "image"
                    ? "Click spots on the picture to note them (C)"
                    : "Click parts of the page to comment on them (C)"
              }
            >
              {commenting ? "Done" : "Comment"}
            </button>
          )}
          {!web && (
            <>
              <button
                className="icon-btn"
                onClick={() => {
                  const body = root.current?.querySelector<HTMLElement>(".fpv-body");
                  if (body) void markUp(body, file.path, file.from);
                }}
                title="Take a screenshot, mark it up, send it to the agent"
                aria-label="Mark up a screenshot"
              >
                <CameraGlyph />
              </button>
              <button className="icon-btn" onClick={reload} title="Reload" aria-label="Reload">
                ↻
              </button>
              {/* Its apps are this Mac's; a file elsewhere has none here. */}
              {!file.machine && <OpenMenu file={file} />}
            </>
          )}
          <button className="icon-btn" onClick={close} aria-label="Close preview" title="Close (Esc)">
            ×
          </button>
        </div>
      </header>
      {!web && <div className="fpv-bar">
        <span className="fpv-where" title={file.path}>
          {file.machine ? `${file.machine}: ` : ""}
          {dirName(file.path)}
        </span>
        {file.kind === "html" && (
          <div className="segmented segmented-sm" role="radiogroup" aria-label="Screen size">
            {SCREENS.map((s) => (
              <button
                key={s.id}
                role="radio"
                aria-checked={screen === s.id}
                className={screen === s.id ? "is-on" : ""}
                onClick={() => setScreen(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
      </div>}
      {commenting && (
        <p className="fpv-commenting">
          {file.kind === "image"
            ? "Click a spot to note it; drag to move around. Esc when you're done."
            : web
              ? "Click an element or drag a region. Hold Option and hover to measure. Esc to finish."
              : "Click what should change. Esc when you're done."}
        </p>
      )}
      <div className="fpv-body">
        {web ? (
          <BrowserView key={file.path} file={file} commenting={commenting} onPick={onPick} onEscape={stopCommenting} />
        ) : (
        <FileView
          key={fileKey(file)}
          file={file}
          rev={rev}
          steps={steps}
          size={sizeOf(screen)}
          commenting={commenting}
          onPick={onPick}
          onEscape={stopCommenting}
        />
        )}
      </div>
      <CommentPanel file={file} path={commentPath} />
      {picked && (
        <CommentBox
          key={`${picked.spot.x},${picked.spot.y}`}
          path={commentPath}
          target={picked.target}
          spot={picked.spot}
          onDone={() => {
            setPicked(null);
            root.current?.focus();
          }}
        />
      )}
    </section>
  );
}

/** `path` somewhere other than here: the app macOS opens it with (the
 *  browser, for a page), the code editor picked in Settings, or Finder. Says
 *  so when it can't. */
export async function openFileIn(path: string, what: "app" | "editor" | "finder") {
  if (what === "app") return openInApp(path);
  if (isPreview()) return flash(`Would open ${baseName(path)} in the ${what}.`);
  try {
    if (what === "finder") await (await import("@tauri-apps/plugin-opener")).revealItemInDir(path);
    else {
      const app = currentEditor();
      if (!app) return flashSetting("No code editor found. Pick one in Settings › Sessions.", { tab: "Sessions", row: "code-editor" });
      await invoke("open_in_editor", { path, app });
    }
  } catch (e) {
    flash(`Couldn't open ${baseName(path)}: ${errText(e)}`);
  }
}

/** What `openFileIn(path, "app")` opens it in, for a menu. */
export const appLabel = (path: string) => (/\.html?$/i.test(path) ? "Browser" : "Default app");

/** Its default app, editor, Finder: the file somewhere other than here. */
function OpenMenu({ file }: { file: PreviewFile }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const run = (what: "app" | "editor" | "finder") => openFileIn(file.path, what);
  const items = [
    { label: appLabel(file.path), run: () => void run("app") },
    { label: "Editor", run: () => void run("editor") },
    { label: "Show in Finder", run: () => void run("finder"), separated: true },
  ];
  return (
    <>
      <button
        className="btn btn-sm"
        aria-haspopup="menu"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.left, y: r.bottom + 4 });
        }}
      >
        Open in…
      </button>
      {at && <ContextMenu items={items} x={at.x} y={at.y} label="Open in" onClose={() => setAt(null)} />}
    </>
  );
}

export interface Picking {
  commenting: boolean;
  onPick: (target: Target, spot: Spot) => void;
  onEscape: () => void;
}

type Steps = { at: number; n: number; go: (by: number) => void };

function FileView({ file, rev, size, steps, ...picking }: { file: PreviewFile; rev: number; size: ScreenSize; steps: Steps } & Picking) {
  switch (file.kind) {
    case "html":
      return <HtmlView file={file} rev={rev} size={size} {...picking} />;
    case "markdown":
      return <MarkdownView path={file.path} machine={file.machine} from={file.from} rev={rev} {...picking} />;
    case "image":
      return <ImageView file={file} rev={rev} steps={steps} {...picking} />;
    case "video":
      return (
        <div className="fpv-stage fpv-image">
          <video key={rev} src={previewUrl(file.path, rev, false, file.machine)} controls autoPlay playsInline />
        </div>
      );
    case "pdf":
      return <PdfView file={file} rev={rev} />;
    case "csv":
      return <SheetView path={file.path} machine={file.machine} rev={rev} />;
    default:
      return <TextView path={file.path} machine={file.machine} rev={rev} goto={file.goto} />;
  }
}

/** Markdown as HTML, sanitized: a doc can't run script in the app. Relative
 *  images load from beside the doc; links to other docs and pages open
 *  here, and web links where links go. */
export function renderMarkdown(text: string, path: string, machine?: string): string {
  const doc = docBody(marked.parse(text, { async: false }) as string);
  const dir = path.slice(0, path.lastIndexOf("/"));
  for (const img of doc.querySelectorAll("img")) {
    const src = img.getAttribute("src") ?? "";
    if (src && !/^[a-z]+:/i.test(src)) img.setAttribute("src", previewUrl(joinPath(dir, src), 0, false, machine));
  }
  return doc.innerHTML;
}

function joinPath(dir: string, rel: string): string {
  if (rel.startsWith("/")) return rel;
  const parts = dir.split("/");
  for (const seg of rel.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== "." && seg !== "") parts.push(seg);
  }
  return parts.join("/");
}

/** The parts of a doc a comment can be about. */
const BLOCKS = "h1, h2, h3, h4, h5, h6, li, tr, blockquote, pre, img, p, .md-diagram";

const textOf = (el: Element) => {
  // A diagram's words are inside it, by its stylesheet.
  const drawn = el.shadowRoot && [...el.shadowRoot.querySelectorAll("text, foreignObject")].map((x) => x.textContent).join(" ");
  const t = (drawn || el.textContent || el.getAttribute("alt") || "").replace(/\s+/g, " ").trim();
  return t.length > 80 ? t.slice(0, 77) + "…" : t;
};

/** The element a doc comment is pinned to: the first block of its kind that
 *  still starts with the text it was made on. */
function findBlock(root: HTMLElement, target: Target): Element | null {
  const start = target.text.replace(/…$/, "");
  return [...root.querySelectorAll(target.tag)].find((el) => textOf(el).replace(/…$/, "").startsWith(start)) ?? null;
}

function MarkdownView({
  path,
  machine,
  from,
  rev,
  commenting,
  onPick,
}: { path: string; machine?: string; from?: string; rev: number } & Picking) {
  const { text, error } = useText(path, rev, machine);
  const doc = useRef<HTMLElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const lit = useRef<Element | null>(null);
  const comments = useAppState().comments[path];
  const [pins, setPins] = useState<{ n: number; top: number; left: number }[]>([]);
  const html = text === null ? "" : renderMarkdown(text, path, machine);

  // Pins sit in the margin, at the top left of what each comment is on.
  useLayoutEffect(() => {
    const place = () => {
      if (!doc.current || !wrap.current) return;
      const base = wrap.current.getBoundingClientRect();
      setPins(
        (comments ?? []).flatMap((c, i) => {
          const el = findBlock(doc.current!, c.target);
          if (!el) return [];
          const r = el.getBoundingClientRect();
          return [{ n: i + 1, top: r.top - base.top + 2, left: Math.max(4, r.left - base.left - 28) }];
        }),
      );
    };
    place();
    const watch = new ResizeObserver(place);
    if (wrap.current) watch.observe(wrap.current);
    return () => watch.disconnect();
  }, [comments, html]);

  // A table scrolls sideways when it's wide, and its columns drag to resize.
  useEffect(() => (doc.current ? fitTables(doc.current) : undefined), [html]);

  // ```mermaid blocks become diagrams.
  const { mode } = useAppState();
  useEffect(() => {
    if (doc.current) void drawDiagrams(doc.current, mode !== "light").catch(() => {});
  }, [html, mode]);

  // Leaving comment mode clears the outline.
  useEffect(() => {
    if (commenting) return;
    lit.current?.classList.remove("is-pick");
    lit.current = null;
  }, [commenting]);

  if (error) return <p className="fpv-empty">{error}</p>;
  if (text === null) return <p className="fpv-empty">Reading…</p>;
  return (
    <div ref={wrap} className={`md-wrap${commenting ? " is-commenting" : ""}`}>
      <article
        ref={doc}
        className="md-doc"
        dangerouslySetInnerHTML={{ __html: html }}
        onMouseOver={(e) => {
          if (!commenting) return;
          const el = (e.target as HTMLElement).closest(BLOCKS);
          if (el === lit.current) return;
          lit.current?.classList.remove("is-pick");
          el?.classList.add("is-pick");
          lit.current = el;
        }}
        onMouseLeave={() => {
          lit.current?.classList.remove("is-pick");
          lit.current = null;
        }}
        onClick={(e) => {
          if (commenting) {
            e.preventDefault();
            const el = (e.target as HTMLElement).closest(BLOCKS);
            if (!el) return;
            const r = el.getBoundingClientRect();
            onPick({ selector: "", tag: el.tagName.toLowerCase(), text: textOf(el) }, { x: r.left, y: r.top, w: r.width, h: r.height });
            return;
          }
          // A diagram's links are inside it (mermaid.ts), where the click's path goes.
          const a = e.nativeEvent.composedPath().find((n): n is Element => n instanceof Element && n.localName === "a");
        const href = a?.getAttribute("href") ?? a?.getAttribute("xlink:href");
        if (!href || href.startsWith("#")) return;
        e.preventDefault();
        if (/^https?:/i.test(href)) {
          openLink(href, from, e.altKey);
        } else if (!/^[a-z]+:/i.test(href)) {
          void openPreview([joinPath(path.slice(0, path.lastIndexOf("/")), href.split("#")[0])], from);
        }
      }}
      />
      {pins.map((p) => (
        <span key={p.n} className="md-pin" style={{ top: p.top, left: p.left }}>
          {p.n}
        </span>
      ))}
    </div>
  );
}

function SheetView({ path, machine, rev }: { path: string; machine?: string; rev: number }) {
  const { text, error } = useText(path, rev, machine);
  if (error) return <p className="fpv-empty">{error}</p>;
  if (text === null) return <p className="fpv-empty">Reading…</p>;
  return <CsvView path={path} text={text} />;
}
