// Boxing what you mean on a marked moment (Moments.tsx): the screenshot just
// taken fills the window, so the app looks to stand still, and each drag
// draws a box on it. Boxes are kept in the screenshot's own pixels;
// markedPng draws them into the copy saved beside it (marked.png).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { COLORS, drawShapes, fitScale, isMark, type Pt } from "../nebula/markup";
import type { MomentBox } from "../nebula/moments";

/** The screenshot with `boxes` drawn in, as a PNG data URL. */
export function markedPng(img: HTMLImageElement, boxes: MomentBox[]): string {
  const k = fitScale(img.naturalWidth, img.naturalHeight);
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.floor(img.naturalWidth * k));
  out.height = Math.max(1, Math.floor(img.naturalHeight * k));
  const ctx = out.getContext("2d")!;
  ctx.drawImage(img, 0, 0, out.width, out.height);
  drawShapes(ctx, boxes, k, img.naturalWidth);
  return out.toDataURL("image/png");
}

export function MomentMarks({
  img,
  boxes,
  onBoxes,
  state,
}: {
  img: HTMLImageElement;
  boxes: MomentBox[];
  onBoxes: (boxes: MomentBox[]) => void;
  state: "open" | "closing";
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [draft, setDraftState] = useState<MomentBox | null>(null);
  // The box being drawn, read at pointerup even before React re-renders.
  const drafting = useRef<MomentBox | null>(null);
  const setDraft = (d: MomentBox | null) => {
    drafting.current = d;
    setDraftState(d);
  };

  // The picture as big as the window lets it be: the window's own size, as
  // it was taken.
  const [view, setView] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const fit = () => {
      const s = Math.min(window.innerWidth / img.naturalWidth, window.innerHeight / img.naturalHeight);
      setView({ w: Math.round(img.naturalWidth * s), h: Math.round(img.naturalHeight * s) });
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [img]);
  const scale = view.w ? view.w / img.naturalWidth : 1;

  useEffect(() => {
    const c = canvas.current;
    if (!c || !view.w) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(view.w * dpr);
    c.height = Math.round(view.h * dpr);
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    drawShapes(ctx, draft ? [...boxes, draft] : boxes, scale * dpr, img.naturalWidth);
  }, [boxes, draft, view, img, scale]);

  const at = (e: React.PointerEvent): Pt => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };

  return (
    <div className="moment-marks" data-state={state} inert={state === "closing" || undefined}>
      <div className="moment-picture" style={{ width: view.w, height: view.h }}>
        <img src={img.src} alt="" draggable={false} />
        <canvas
          ref={canvas}
          aria-label="The screenshot: drag to box what you mean"
          style={{ width: view.w, height: view.h }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            // Keep the note field's focus, so typing goes on after a box.
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // A synthetic press (scripts/drive drag) has no pointer to capture.
            }
            const p = at(e);
            setDraft({ kind: "box", color: COLORS[0], from: p, to: p });
          }}
          onPointerMove={(e) => {
            const d = drafting.current;
            if (d) setDraft({ ...d, to: at(e) });
          }}
          onPointerUp={() => {
            const d = drafting.current;
            if (d && isMark(d)) onBoxes([...boxes, d]);
            setDraft(null);
          }}
        />
      </div>
      <p className="moment-marks-hint" aria-hidden>
        Drag to box what you mean
      </p>
    </div>
  );
}
