// How big a reply's picture gets when it's enlarged in the thread
// (reader/Enlarged.tsx): as wide as the pane allows, short enough to see
// whole over the reply box, never bigger than it is.

export interface PictureFit {
  /** The frame's width, and how far its left edge is from its column's. */
  width: number;
  left: number;
  /** The picture's part of the frame. */
  height: number;
}

/** Clear of the pane's edges, and of the turn rail at the right. */
const SIDE = 44;
/** The frame's header and border, and some air over and under it. */
const CHROME = 80;
/** Inside the frame, around the picture. */
const PAD = 16;
const MIN_HEIGHT = 200;

/** `column` is where the frame sits, `pane` what's visible around it. Only
 *  with `wide` may it reach past the column. */
export function fitPicture(
  picture: { width: number; height: number },
  column: { left: number; width: number },
  pane: { left: number; width: number; height: number },
  wide: boolean,
): PictureFit {
  const most = wide ? Math.max(column.width, pane.width - 2 * SIDE) : column.width;
  const tall = Math.max(MIN_HEIGHT, pane.height - CHROME);
  const scale = Math.min(1, (most - PAD) / picture.width, (tall - PAD) / picture.height);
  // A narrow picture keeps the column's width rather than shrinking the frame.
  const width = Math.round(Math.min(most, Math.max(column.width, picture.width * scale + PAD)));
  const height = Math.round(Math.max(MIN_HEIGHT, picture.height * scale + PAD));
  if (width <= column.width) return { width, left: 0, height };
  // Centred on its column, moved in where that would pass an edge.
  const centred = column.left - (width - column.width) / 2;
  const left = Math.min(Math.max(centred, pane.left + SIDE), pane.left + pane.width - SIDE - width);
  return { width, left: Math.round(left - column.left), height };
}
