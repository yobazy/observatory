// A picture in the preview (Preview.tsx) or enlarged in a reply
// (reader/Enlarged.tsx): zoom, pan, and notes pinned to spots on it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAppState } from "../nebula/store";
import { baseName, previewUrl, type PreviewFile } from "../nebula/preview";
import type { Picking } from "./Preview";
import { PreviewImage } from "./PreviewImage";

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;

/** How far the pointer moves before a press is a drag, not a click. */
const DRAG_PX = 4;

/** A picture, fit to the pane. A click zooms to its real size where you
 *  clicked (or doubles a small one), another fits it again; pinch, ⌘-scroll,
 *  + and − zoom too, 0 fits. Zoomed in, it drags to move around. In comment
 *  mode a click notes that spot, and the notes stay pinned on it. The bar
 *  under it says how big, and with `steps` goes to the other open files.
 *  `onSize` hears its real size once it has loaded. */
export function ImageView({
  file,
  rev,
  commenting,
  onPick,
  steps,
  onSize,
  fill = false,
}: {
  file: PreviewFile;
  rev: number;
  steps?: { at: number; n: number; go: (by: number) => void };
  onSize?: (width: number, height: number) => void;
  /** Fitting may draw it bigger than it is. */
  fill?: boolean;
} & Omit<Picking, "onEscape">) {
  const notes = useAppState().comments[file.path];
  const stage = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  // null fits it to the pane; a number is its scale, 1 for real pixels.
  const [zoom, setZoom] = useState<number | null>(null);
  const [fit, setFit] = useState(1);
  // The point of the picture to keep under the pointer as the zoom changes.
  const anchor = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null);
  // A press on the picture: where it started, and whether it became a drag.
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const [panning, setPanning] = useState(false);
  // Where the picture sits in the stage's scrolled content, for the pins.
  const [box, setBox] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const place = useCallback(() => {
    const el = img.current;
    if (el) setBox({ left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight });
  }, []);

  const fillNow = useRef(fill);
  fillNow.current = fill;

  const scaleNow = () => {
    const el = img.current;
    return el?.naturalWidth ? el.offsetWidth / el.naturalWidth : 1;
  };
  const fitScale = () => {
    const el = img.current;
    const box = stage.current;
    if (!el?.naturalWidth || !box) return 1;
    // The room inside the padding, which is taller at the bottom for the bar.
    const pad = getComputedStyle(box);
    const w = box.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
    const h = box.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom);
    return Math.min(fillNow.current ? MAX_ZOOM : 1, w / el.naturalWidth, h / el.naturalHeight);
  };
  const measure = () => setFit(fitScale());

  /** Zoom to `next` (null: fit), keeping the picture still at (x, y), or at
   *  the middle of the pane. */
  const zoomTo = useCallback((next: number | null, x?: number, y?: number) => {
    const el = img.current;
    const box = stage.current;
    if (!el || !box) return;
    const r = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const px = x ?? b.left + b.width / 2;
    const py = y ?? b.top + b.height / 2;
    anchor.current = { fx: (px - r.left) / r.width, fy: (py - r.top) / r.height, x: px, y: py };
    if (next !== null) next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    // Zoomed out to the fit or past it is just fit.
    setZoom(next !== null && next <= fitScale() + 0.001 ? null : next);
  }, []);
  const zoomBy = useCallback((factor: number, x?: number, y?: number) => zoomTo(scaleNow() * factor, x, y), [zoomTo]);

  useLayoutEffect(() => {
    const a = anchor.current;
    const el = img.current;
    const box = stage.current;
    anchor.current = null;
    if (!a || !el || !box || zoom === null) return;
    const r = el.getBoundingClientRect();
    box.scrollLeft += r.left + a.fx * r.width - a.x;
    box.scrollTop += r.top + a.fy * r.height - a.y;
  }, [zoom]);

  // Pinch (which arrives as a wheel with ctrl) and ⌘-scroll zoom; plain
  // scrolling still pans. Passive listeners can't stop the page zooming.
  useEffect(() => {
    const box = stage.current;
    if (!box) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => box.removeEventListener("wheel", onWheel);
  }, [zoomBy]);

  // + and − from anywhere in the preview (or Enlarged.tsx's frame), as ← and → are.
  useEffect(() => {
    const pane = stage.current?.closest<HTMLElement>(".fpv, .rd-big");
    if (!pane) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("textarea, input, select") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "=" || e.key === "+") zoomBy(1.25);
      else if (e.key === "-") zoomBy(0.8);
      else if (e.key === "0") zoomTo(null);
      else return;
      e.preventDefault();
    };
    pane.addEventListener("keydown", onKey);
    return () => pane.removeEventListener("keydown", onKey);
  }, [zoomBy, zoomTo]);

  useEffect(() => {
    const box = stage.current;
    if (!box) return;
    const watch = new ResizeObserver(() => {
      measure();
      place();
    });
    watch.observe(box);
    if (img.current) watch.observe(img.current);
    return () => watch.disconnect();
  }, [place]);
  useLayoutEffect(place, [zoom, place]);

  const el = img.current;
  const zoomed = zoom !== null && !!el?.naturalWidth;
  return (
    <div className="fpv-picture">
      <div
        ref={stage}
        className={`fpv-stage fpv-image${zoomed ? " is-zoomed" : ""}${commenting ? " is-commenting" : ""}${panning ? " is-panning" : ""}`}
        // Zoomed in, a press drags the picture around, as in Preview.
        onPointerDown={(e) => {
          const box = stage.current;
          if (e.button !== 0 || !box) return;
          drag.current = { x: e.clientX, y: e.clientY, left: box.scrollLeft, top: box.scrollTop, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          const box = stage.current;
          if (!d || !box || !(e.buttons & 1)) return;
          if (!d.moved) {
            if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_PX) return;
            d.moved = true;
            box.setPointerCapture(e.pointerId);
            setPanning(true);
          }
          box.scrollLeft = d.left - (e.clientX - d.x);
          box.scrollTop = d.top - (e.clientY - d.y);
        }}
        onPointerUp={() => setPanning(false)}
        onPointerCancel={() => {
          drag.current = null;
          setPanning(false);
        }}
      >
        <PreviewImage
          ref={img}
          src={previewUrl(file.path, rev, false, file.machine)}
          alt={baseName(file.path)}
          draggable={false}
          onLoad={(e) => {
            onSize?.(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
            measure();
            place();
          }}
          style={zoomed ? { width: el!.naturalWidth * zoom!, height: el!.naturalHeight * zoom! } : undefined}
          title={commenting ? "Click a spot to note it" : zoomed ? "Drag to move around, click to fit" : "Click to zoom in"}
          onClick={(e) => {
            // The end of a drag isn't a click.
            const dragged = drag.current?.moved;
            drag.current = null;
            if (dragged) return;
            if (commenting) {
              const r = e.currentTarget.getBoundingClientRect();
              const at = {
                x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
                y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
              };
              onPick({ selector: "", tag: "img", text: "", at }, { x: e.clientX, y: e.clientY, w: 0, h: 0 });
              return;
            }
            zoomTo(zoomed ? null : Math.max(1, fitScale() * 2), e.clientX, e.clientY);
          }}
        />
        {notes?.map((c, i) =>
          c.target.at ? (
            <span
              key={c.id}
              className={`md-pin fpv-pin${c.sent ? " is-sent" : ""}`}
              style={{ left: box.left + c.target.at.x * box.width, top: box.top + c.target.at.y * box.height }}
              title={c.note}
            >
              {i + 1}
            </span>
          ) : null,
        )}
      </div>
      <div className="fpv-picbar" role="toolbar" aria-label="Picture">
        {steps && steps.n > 1 && (
          <>
            <button className="icon-btn" onClick={() => steps.go(-1)} aria-label="Previous file" title="Previous (←)">
              ‹
            </button>
            <span className="fpv-picbar-n">
              {steps.at + 1} of {steps.n}
            </span>
            <button className="icon-btn" onClick={() => steps.go(1)} aria-label="Next file" title="Next (→)">
              ›
            </button>
            <span className="fpv-picbar-sep" />
          </>
        )}
        <button className="icon-btn" onClick={() => zoomBy(0.8)} aria-label="Zoom out" title="Zoom out (−)">
          −
        </button>
        <button
          className="fpv-picbar-pct"
          onClick={() => zoomTo(zoomed ? null : 1)}
          title={zoomed ? "Fit to the pane (0)" : "Real size"}
        >
          {zoomed ? `${Math.round(zoom! * 100)}%` : `Fit · ${Math.round(fit * 100)}%`}
        </button>
        <button className="icon-btn" onClick={() => zoomBy(1.25)} aria-label="Zoom in" title="Zoom in (+)">
          +
        </button>
      </div>
    </div>
  );
}
