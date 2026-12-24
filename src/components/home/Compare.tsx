// The options' pictures, big, one at a time in the same place: A and B switch
// what you see at the same zoom and spot, so what differs shows. Looking
// doesn't pick; Choose does. Esc goes back to the card as you left it.
import { useLayoutEffect, useRef, useState } from "react";
import { previewUrl, type PreviewFile } from "../../nebula/preview";
import { Scrim } from "../Scrim";
import { useTopEscape } from "../useTopEscape";

export interface Side {
  letter: string;
  label: string;
  files: PreviewFile[];
}

const ZOOMS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

export function Compare({ question, sides, start, picked, onPick, onClose }: { question: string; sides: Side[]; start: string; picked: string; onPick: (letter: string) => void; onClose: () => void }) {
  const [letter, setLetter] = useState(sides.some((s) => s.letter === start) ? start : sides[0].letter);
  const [zoom, setZoom] = useState(1);
  const [page, setPage] = useState(0);
  const pane = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useTopEscape(onClose);
  useLayoutEffect(() => root.current?.focus(), []);
  const side = sides.find((s) => s.letter === letter) ?? sides[0];
  const pages = Math.max(...sides.map((s) => s.files.length));
  // The middle of what you see stays in the middle.
  const mid = useRef<{ x: number; y: number } | null>(null);
  const zoomTo = (to: number) => {
    const el = pane.current;
    if (el) mid.current = { x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth, y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight };
    setZoom(to);
  };
  useLayoutEffect(() => {
    const el = pane.current;
    if (el && mid.current) el.scrollTo(mid.current.x * el.scrollWidth - el.clientWidth / 2, mid.current.y * el.scrollHeight - el.clientHeight / 2);
    mid.current = null;
  }, [zoom]);
  const bigger = ZOOMS.find((z) => z > zoom);
  const smaller = [...ZOOMS].reverse().find((z) => z < zoom);
  const step = (by: number) => setLetter(sides[(sides.indexOf(side) + by + sides.length) % sides.length].letter);
  return (
    <Scrim className="hub-compare-scrim" returnFocus onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={root}
        className="hub-compare"
        role="dialog"
        aria-modal="true"
        aria-label={`Compare: ${question}`}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          const s = e.key.length === 1 ? sides.find((x) => x.letter === e.key.toUpperCase()) : undefined;
          if (e.key === "ArrowLeft") step(-1);
          else if (e.key === "ArrowRight") step(1);
          else if (s) setLetter(s.letter);
          else if ((e.key === "+" || e.key === "=") && bigger) zoomTo(bigger);
          else if (e.key === "-" && smaller) zoomTo(smaller);
          else if (e.key === "0") zoomTo(1);
          else if (e.key === "Tab") return keepIn(e.currentTarget, e);
          else return;
          e.preventDefault();
        }}
      >
        <header>
          <div className="segmented segmented-sm" role="group" aria-label="Which one you see">
            {sides.map((s) => (
              <button key={s.letter} aria-pressed={s === side} className={s === side ? "is-on" : ""} onClick={() => setLetter(s.letter)}>
                {s.letter} · {s.label}
                {picked === s.letter ? " ✓" : ""}
              </button>
            ))}
          </div>
          {pages > 1 && (
            <button className="btn btn-sm" onClick={() => setPage((page + 1) % pages)}>
              Picture {page + 1} of {pages}
            </button>
          )}
          <span className="hub-zoom" role="group" aria-label="Zoom">
            <button className="btn btn-sm" disabled={!smaller} onClick={() => smaller && zoomTo(smaller)} aria-label="Smaller" title="Smaller (-)">
              −
            </button>
            <button className="btn btn-sm" onClick={() => zoomTo(1)} title="Fit the width (0)">
              {Math.round(zoom * 100)}%
            </button>
            <button className="btn btn-sm" disabled={!bigger} onClick={() => bigger && zoomTo(bigger)} aria-label="Bigger" title="Bigger (+)">
              +
            </button>
          </span>
          <button className="btn btn-sm btn-primary" disabled={picked === side.letter} onClick={() => onPick(side.letter)}>
            {picked === side.letter ? `${side.letter} is chosen` : `Choose ${side.letter}`}
          </button>
          <button className="btn btn-sm" onClick={onClose} title="Esc">
            Done
          </button>
        </header>
        <div className="hub-pane" ref={pane} tabIndex={0} aria-label="Picture, scrolls">
          {/* On top of each other, so they share the scroll. */}
          <div className="hub-stack" style={{ width: `${zoom * 100}%` }}>
            {sides.map((s) => {
              const f = s.files[page];
              return f ? (
                <img key={s.letter} src={previewUrl(f.path, f.modified, false, f.machine)} alt={`${s.letter}, ${s.label}`} className={s === side ? "" : "is-under"} aria-hidden={s !== side} draggable={false} />
              ) : s === side ? (
                <p key={s.letter} className="hub-note">
                  {s.letter} has no picture {page + 1}.
                </p>
              ) : null;
            })}
          </div>
        </div>
      </div>
    </Scrim>
  );
}

/** Tab goes round inside the dialog. */
function keepIn(el: HTMLElement, e: { shiftKey: boolean; preventDefault: () => void }) {
  const all = [...el.querySelectorAll<HTMLElement>("button:not(:disabled), [tabindex='0']")];
  const at = all.indexOf(document.activeElement as HTMLElement);
  if (e.shiftKey ? at <= 0 : at === all.length - 1) {
    e.preventDefault();
    all[e.shiftKey ? all.length - 1 : 0]?.focus();
  }
}
