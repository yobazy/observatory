import { useRef, type PointerEvent } from "react";
import { useShowable } from "./ReaderAttach";
import { previewUrl } from "../nebula/preview";
import { workTitle, type Work } from "../nebula/fluidWork";
import { FluidArt } from "./FluidArt";
import { siteItem } from "../nebula/workspaceItems";

/** Both ends of the gesture also have single-click, keyboard-accessible
 * controls. Movement is on a transform, never the conversation's width. */
export function useLift(onDrop: () => void) {
  const origin = useRef<{ x: number; y: number; id: number } | null>(null);
  const dragged = useRef(false);
  const finish = (e: PointerEvent<HTMLButtonElement>) => {
    if (origin.current?.id !== e.pointerId) return;
    const go = dragged.current && e.type === "pointerup";
    origin.current = null;
    e.currentTarget.style.removeProperty("transform");
    delete e.currentTarget.dataset.lift;
    if (go) onDrop();
  };
  return {
    onPointerDown(e: PointerEvent<HTMLButtonElement>) {
      if (!e.isPrimary || e.button !== 0) return;
      dragged.current = false;
      origin.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove(e: PointerEvent<HTMLButtonElement>) {
      const start = origin.current;
      if (!start || start.id !== e.pointerId) return;
      const x = e.clientX - start.x,
        y = e.clientY - start.y;
      const lift = Math.hypot(x, y);
      dragged.current = lift > 52;
      e.currentTarget.dataset.lift = String(dragged.current);
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        e.currentTarget.style.transform = "translate(" + x * 0.32 + "px," + y * 0.32 + "px) scale(" + Math.min(1.22, 1 + lift / 450) + ")";
    },
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture: finish,
    onClick(e: React.MouseEvent) {
      if (!e.detail || !dragged.current) onDrop();
    },
  };
}

interface Source {
  from: string;
  root: string;
}
function Piece({ item, open, from, root }: Source & { item: Work; open: () => void }) {
  const thumbnail = useShowable(item.kind === "picture" ? item.paths!.slice(0, 1) : [], from, root)[0];
  const grab = useLift(open);
  const kind = workTitle(item);
  const label = item.kind === "reply" ? item.title : kind + " · " + item.title;
  const art = item.kind === "movie" ? "Film" : item.kind === "picture" ? "Photo" : item.kind === "changes" ? "Code" : item.title;
  return (
    <button type="button" className="fs-piece" title={label} aria-label={"Show " + label} {...grab}>
      {thumbnail ? (
        <img className="fluid-art" loading="lazy" draggable={false} src={previewUrl(thumbnail.file.path, 0, false, thumbnail.file.machine)} alt="" />
      ) : (
        <FluidArt name={art} item={item.url ? (siteItem(item.url) ?? undefined) : undefined} />
      )}
      <span>{item.title}</span>
    </button>
  );
}

export function FluidShelf({ items, open, from, root }: Source & { items: Work[]; open: (w: Work) => void }) {
  return (
    <nav className="fs-shelf" aria-label="Work in this thread">
      {items.map((w) => (
        <Piece from={from} root={root} item={w} key={w.id} open={() => open(w)} />
      ))}
    </nav>
  );
}
