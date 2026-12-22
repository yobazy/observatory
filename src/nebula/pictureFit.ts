// How big a reply's picture gets when it's enlarged in the thread
// (reader/Enlarged.tsx): as wide as the pane allows, short enough to see
// whole over the reply box, never bigger than it is.

export interface PictureFit {
  /** The frame's width, and how far its left edge is from its column's. */
  width: number;
  left: number;
  /** The picture's part of the frame. */
  height: number;
  /** The picture's own width in it, once the frame's size was dragged: it
   *  fills that, past its real size too. */
  picture?: number;
}

/** A size the frame was dragged to: its width, and its picture part's height. */
export interface FrameSize {
  width: number;
  height: number;
}

/** Clear of the pane's edges, and of the turn rail at the right. */
const SIDE = 44;
/** The frame's header and border, and some air over and under it. */
const CHROME = 80;
/** Inside the frame, around the picture. */
const PAD = 16;
/** The frame's border, both sides, which its width counts. */
const BORDER = 2;
const MIN_HEIGHT = 200;
/** Dragged, it may come closer to the pane's edges, and be taller than the
 *  pane: the thread scrolls. */
const DRAGGED_SIDE = 12;
const MIN_WIDTH = 320;
const MAX_HEIGHT = 4000;

/** `column` is where the frame sits, `pane` what's visible around it. Only
 *  with `wide` may it reach past the column. `size` is what it was dragged
 *  to, if it was. */
export function fitPicture(
  picture: { width: number; height: number },
  column: { left: number; width: number },
  pane: { left: number; width: number; height: number },
  wide: boolean,
  size: FrameSize | null = null,
): PictureFit {
  if (size) {
    const most = wide ? Math.max(column.width, pane.width - 2 * DRAGGED_SIDE) : column.width;
    const width = Math.round(Math.min(most, Math.max(MIN_WIDTH, size.width)));
    const height = Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, size.height)));
    const scale = Math.min((width - PAD - BORDER) / picture.width, (height - PAD) / picture.height);
    return { width, left: leftOf(width, column, pane, wide ? DRAGGED_SIDE : null), height, picture: Math.floor(picture.width * scale) };
  }
  const most = wide ? Math.max(column.width, pane.width - 2 * SIDE) : column.width;
  const tall = Math.max(MIN_HEIGHT, pane.height - CHROME);
  const scale = Math.min(1, (most - PAD) / picture.width, (tall - PAD) / picture.height);
  // A narrow picture keeps the column's width rather than shrinking the frame.
  const width = Math.round(Math.min(most, Math.max(column.width, picture.width * scale + PAD)));
  const height = Math.round(Math.max(MIN_HEIGHT, picture.height * scale + PAD));
  if (width <= column.width) return { width, left: 0, height };
  return { width, left: leftOf(width, column, pane, SIDE), height };
}

/** Centred on its column, moved in where that would come closer than `side`
 *  to the pane's edge (null: it's within its column). */
function leftOf(width: number, column: { left: number; width: number }, pane: { left: number; width: number }, side: number | null): number {
  const centred = column.left - (width - column.width) / 2;
  const left = side === null ? centred : Math.min(Math.max(centred, pane.left + side), pane.left + pane.width - side - width);
  return Math.round(left - column.left);
}
