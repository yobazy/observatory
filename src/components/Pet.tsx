import { memo, useEffect, useMemo, useRef, useState } from "react";
import { CAT_W, H, SCALE, TICK_MS, type Frame } from "./petBrain";
import { BOOK, COAT, FRAMES, LAPTOP, TELESCOPE, TELESCOPE_W } from "./petFrames";
import {
  EAR,
  EYE,
  FRAME_H,
  FRAME_W,
  framePaths,
  NOSE,
  SHINE,
  type Coat,
  type Px,
} from "../vendor/pixel-pets/frames.ts";
import { DESK, DESK_W, deskStep, doingNow, PROP_AT, type Desk } from "./workCat";
import type { Act } from "../nebula/transcript";
import { useReducedMotion } from "../nebula/reducedMotion";

// The pixel pets: PixelSprite draws any of pixel-pets' animals, and WorkCat
// is the cat that keeps a working thread company in the Read view. The pet
// you talk to, in the window's corner, is CornerPet.tsx.

export type Palette = Record<Exclude<Px, ".">, string>;

/** A coat's colors, with the eyes, nose and ears everyone shares. */
export const paletteOf = (coat: Coat): Palette => ({
  O: coat.O, // fur
  D: coat.D, // stripes
  W: coat.W, // muzzle, chest, paws
  S: coat.S, // shade
  X: coat.X, // outline
  K: EYE,
  H: SHINE,
  P: NOSE,
  E: EAR,
});

const COLORS = paletteOf(COAT);

/** One path per color, from pixel-pets, rather than a rect per pixel.
 *  `size` is the animal's size against the frame (pixel-pets' SIZE), grown
 *  or shrunk from its feet. */
export function PixelSprite({ rows, colors, width, size = 1 }: { rows: string[]; colors: Palette; width: number; size?: number }) {
  const paths = useMemo(() => framePaths(rows), [rows]);
  const fit = size === 1 ? null : { s: size, dx: (FRAME_W * (1 - size)) / 2, dy: FRAME_H * (1 - size) };
  const body = (Object.keys(paths) as Exclude<Px, ".">[]).map((c) => <path key={c} d={paths[c]} fill={colors[c]} />);
  return (
    <svg
      width={width}
      height={(width * FRAME_H) / FRAME_W}
      viewBox={`0 0 ${FRAME_W} ${FRAME_H}`}
      shapeRendering="crispEdges"
      overflow="visible"
      aria-hidden
    >
      {fit ? <g transform={`translate(${fit.dx} ${fit.dy}) scale(${fit.s})`}>{body}</g> : body}
    </svg>
  );
}

function Sprite({ frame }: { frame: Frame }) {
  return <PixelSprite rows={FRAMES[frame]} colors={COLORS} width={CAT_W} />;
}

const SCOPE_COLORS: Record<string, string> = {
  T: "var(--accent)",
  H: "var(--accent)",
  B: "var(--faint)",
  E: "var(--muted)",
  L: "var(--muted)",
};

const Telescope = memo(function Telescope() {
  return (
    <svg
      width={TELESCOPE_W * SCALE}
      height={H * SCALE}
      viewBox={`0 0 ${TELESCOPE_W} ${H}`}
      shapeRendering="crispEdges"
      overflow="visible"
      aria-hidden
    >
      {TELESCOPE.flatMap((row, y) =>
        [...row].map((c, x) => (c === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width="1.02" height="1.02" fill={SCOPE_COLORS[c]} />)),
      )}
    </svg>
  );
});

const PROP_COLORS: Record<string, string> = {
  M: "var(--muted)",
  S: "var(--accent)",
  A: "var(--accent)",
  W: COLORS.W,
};

/** A laptop or a book for the working line's cat, drawn once. */
const Prop = memo(function Prop({ rows }: { rows: string[] }) {
  const w = rows[0].length;
  return (
    <svg width={w * SCALE} height={H * SCALE} viewBox={`0 0 ${w} ${H}`} shapeRendering="crispEdges" aria-hidden>
      {rows.flatMap((row, y) =>
        [...row].map((c, x) => (c === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width="1.02" height="1.02" fill={PROP_COLORS[c]} />)),
      )}
    </svg>
  );
});

const BUBBLE_TEXT: Record<string, string> = {
  heart: "♥",
  "!": "!",
  z: "z",
  note: "♪",
  star: "✦",
  sweat: "💧",
};

/** The cat on the Read view's working line, acting out the step under
 *  way: typing at a laptop while it edits, over a book while it reads,
 *  pacing while a command runs, at the telescope while it searches the
 *  web. A failed command gets a sweat, and one thing going on for two
 *  minutes a nap. `what` is the working line's words, so a new step, even
 *  of the same kind, wakes it. */
export const WorkCat = memo(function WorkCat({ act, what, failed }: { act: Act | null; what: string; failed: number }) {
  const reduced = useReducedMotion();
  const [desk, setDesk] = useState<Desk>(() => deskStep(DESK, doingNow(act, 0)));
  const now = useRef({ act, what, at: Date.now() });
  if (now.current.act !== act || now.current.what !== what) now.current = { act, what, at: Date.now() };

  useEffect(() => {
    if (reduced) return;
    const t = setInterval(() => {
      if (!document.hidden) setDesk((d) => deskStep(d, doingNow(now.current.act, Date.now() - now.current.at)));
    }, TICK_MS);
    return () => clearInterval(t);
  }, [reduced]);

  // A step that just failed, not the ones failed before the line showed.
  const seen = useRef(failed);
  useEffect(() => {
    if (failed > seen.current) setDesk((d) => ({ ...d, bubble: "sweat", bubbleLeft: 14 }));
    seen.current = failed;
  }, [failed]);

  const doing = doingNow(act, 0);
  const shown = reduced ? deskStep(DESK, doing) : desk;
  const facingLeft = shown.dir === -1;
  return (
    <span className="wc-desk" style={{ width: DESK_W }}>
      <button
        className="pet-cat"
        style={{ transform: `translateX(${shown.x}px)` }}
        onClick={() => setDesk((d) => ({ ...d, bubble: "heart", bubbleLeft: 12 }))}
        aria-label="The cat, keeping the agent company. Click to pet it."
        title="Pet the cat"
      >
        <span className={facingLeft ? "pet-flip" : undefined}>
          <Sprite frame={shown.frame} />
        </span>
        {shown.bubble && !reduced && (
          <span className={`pet-bubble pet-bubble-${shown.bubble}`} aria-hidden>
            {BUBBLE_TEXT[shown.bubble]}
          </span>
        )}
      </button>
      {shown.frame.startsWith("type") && (
        <span className="pet-scope" style={{ transform: `translateX(${PROP_AT.edit}px)` }} aria-hidden>
          <Prop rows={LAPTOP} />
        </span>
      )}
      {shown.frame.startsWith("read") && (
        <span className="pet-scope" style={{ transform: `translateX(${PROP_AT.read}px)` }} aria-hidden>
          <Prop rows={BOOK} />
        </span>
      )}
      {shown.frame.startsWith("gaze") && (
        <span className="pet-scope" style={{ transform: `translateX(${PROP_AT.web}px)` }} aria-hidden>
          <Telescope />
        </span>
      )}
    </span>
  );
});
