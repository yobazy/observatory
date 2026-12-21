// The card a path shows while the pointer rests on it: the file, small.
// Moved out of Preview.tsx to keep it under the size ratchet.
import { PreviewImage } from "./PreviewImage";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { isPreview } from "../nebula/client";
import {
  baseName,
  cardPointer,
  DEMO_HTML,
  describe,
  dirName,
  hideCard,
  openPreview,
  previewUrl,
  readText,
  useHover,
  type PreviewFile,
} from "../nebula/preview";
import { remotePage } from "../nebula/remotePage";
import { folderUrl } from "./HtmlView";
import { renderMarkdown } from "./Preview";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const CARD_W = 340;
const CARD_H = 272;

/** A path's preview beside the pointer while it rests on the path. */
export function HoverCard() {
  const hover = useHover();
  const [file, setFile] = useState<PreviewFile | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setFile(null);
    setText(null);
    setError(null);
    if (!hover) return;
    let live = true;
    describe(hover.path, hover.from)
      .then(async (f) => {
        if (!live) return;
        setFile(f);
        if (f.kind === "markdown" || f.kind === "text" || f.kind === "csv" || (f.kind === "html" && f.machine)) {
          const t = await readText(f.path, f.machine);
          if (live) setText(t);
        }
      })
      .catch((e) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [hover?.path]);

  if (!hover) return null;
  // Another machine's page is framed from its text (HtmlView.tsx).
  const page = file?.kind === "html" && file.machine && text !== null ? remotePage(text, folderUrl(file.path, file.machine)) : null;
  // Beside the pointer, kept inside the window.
  const left = Math.min(hover.x + 14, window.innerWidth - CARD_W - 12);
  const below = hover.y + 18 + CARD_H < window.innerHeight;
  const top = below ? hover.y + 18 : Math.max(12, hover.y - CARD_H - 14);

  return createPortal(
    <div
      className="fpv-card"
      style={{ left, top, width: CARD_W }}
      onMouseEnter={() => cardPointer(true)}
      onMouseLeave={() => cardPointer(false)}
      onClick={() => {
        hideCard();
        void openPreview([hover.path], hover.from);
      }}
      role="button"
      aria-label={`Open ${baseName(hover.path)} in the preview`}
    >
      <div className="fpv-card-body">
        {error ? (
          <p className="fpv-empty">{error}</p>
        ) : !file ? (
          <p className="fpv-empty">…</p>
        ) : file.kind === "html" && (!file.machine || page !== null) ? (
          <iframe
            className="fpv-thumb"
            title={baseName(file.path)}
            sandbox="allow-scripts"
            tabIndex={-1}
            {...(isPreview() || page !== null ? { srcDoc: page ?? DEMO_HTML } : { src: previewUrl(file.path, 0, false, file.machine) })}
          />
        ) : file.kind === "image" ? (
          <PreviewImage className="fpv-card-img" src={previewUrl(file.path, 0, false, file.machine)} alt="" />
        ) : file.kind === "video" ? (
          <video className="fpv-card-img" src={previewUrl(file.path, 0, false, file.machine)} muted autoPlay loop playsInline />
        ) : file.kind === "markdown" && text !== null ? (
          <article className="md-doc md-doc-mini" dangerouslySetInnerHTML={{ __html: renderMarkdown(text.slice(0, 4000), file.path, file.machine) }} />
        ) : text !== null ? (
          <pre className="fpv-text fpv-text-mini">{text.split("\n").slice(0, 16).join("\n")}</pre>
        ) : (
          <p className="fpv-empty">{file.kind === "pdf" ? "PDF" : "…"}</p>
        )}
      </div>
      <footer className="fpv-card-foot">
        <span className="fpv-card-name">{baseName(hover.path)}</span>
        <span className="fpv-card-dir">{dirName(hover.path)}</span>
        <span className="fpv-card-hint">Click to open</span>
      </footer>
    </div>,
    document.body,
  );
}
