// What's offered for the board but isn't on it yet (FluidCompare.tsx):
// outlined where it would go, to move, add or dismiss. Out of sight, a solid
// marker at that edge shows what it is and takes you there.
import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import type { Box, Edge, Point } from "../nebula/openBoard";
import "./fluidCompare.css";

export interface Preview {
  key: string;
  letter: string;
  title: string;
  why: string;
  box: Box;
  body: ReactNode;
  add: () => void;
  dismiss: () => void;
  move: (to: Point) => void;
}
/** Under what it looks like: its name, why it's here, and what to do. */
export const FOOT = 82;

export function PreviewCard({ p, z }: { p: Preview; z: number }) {
  const from = useRef<{ x: number; y: number; id: number } | null>(null);
  const [by, drag] = useState<Point>();
  const at = (e: PointerEvent) => ({ x: (e.clientX - from.current!.x) / z, y: (e.clientY - from.current!.y) / z });
  const end = () => ((from.current = null), drag(undefined));
  return (
    <div className="fo-item fo-ghost" role="group" aria-label={`Preview ${p.letter}: ${p.title}`} data-held={!!by || undefined}
      style={{ width: p.box.w, height: p.box.h, transform: `translate(${p.box.x + (by?.x ?? 0)}px,${p.box.y + (by?.y ?? 0)}px)` } as CSSProperties}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest("button")) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
      }}
      onPointerMove={(e) => from.current?.id === e.pointerId && drag(at(e))}
      onPointerUp={(e) => {
        if (from.current?.id !== e.pointerId) return;
        const to = at(e);
        end();
        if (Math.hypot(to.x, to.y) * z > 5) p.move({ x: Math.round(p.box.x + to.x), y: Math.round(p.box.y + to.y) });
      }}
      onPointerCancel={end}>
      <div className="fo-ghost-body">{p.body}</div>
      <b className="fc-letter">{p.letter}</b>
      <div className="fo-ghost-foot">
        <strong title={p.title}>{p.title}</strong>
        <small title={p.why}>{p.why}</small>
        <span>
          <button type="button" className="fc-do" onClick={p.add}>Add</button>
          <button type="button" onClick={p.dismiss}>Dismiss</button>
        </span>
      </div>
    </div>
  );
}

const ARROW = { left: "←", right: "→", top: "↑", bottom: "↓" };
export function PreviewEdge({ edge, previews, go }: { edge: Edge; previews: Preview[]; go: () => void }) {
  return (
    <>
      <i className="fc-glow" data-edge={edge} aria-hidden="true" />
      <button type="button" className="fo-edge fc-edge" data-edge={edge} onPointerDown={(e) => e.stopPropagation()} onClick={go}>
        <b aria-hidden="true">{ARROW[edge]}</b>
        {previews.map((p) => <span className="fc-thumb" key={p.key} aria-hidden="true">{p.body}</span>)}
        <span className="fc-words">
          <strong>{previews.map((p) => p.letter).join(" and ")} to compare</strong>
          <small>{previews.map((p) => p.title).join(" and ")}</small>
        </span>
      </button>
    </>
  );
}
