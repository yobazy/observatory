// How big the whole app is drawn (Settings › Appearance › App size): the
// page's own zoom, so text, icons and spacing grow together. A page's pixels
// are then not the window's points, which is what macOS and the webviews laid
// over the page (nativeView.ts) go by; these turn one into the other. Kept
// free of the app so its tests run under plain Node; appZoom.ts applies it.

export const APP_SIZES = [
  { id: "small", label: "Small", zoom: 0.9 },
  { id: undefined, label: "Medium", zoom: 1 },
  { id: "large", label: "Large", zoom: 1.1 },
  { id: "larger", label: "Larger", zoom: 1.2 },
] as const;

export type AppSize = NonNullable<(typeof APP_SIZES)[number]["id"]>;

const sizeOf = (prefs: { appSize?: unknown }) => APP_SIZES.find((s) => s.id === prefs.appSize) ?? APP_SIZES[1];

/** The picked size's name, "medium" when unset or unknown. */
export const appSizeId = (prefs: { appSize?: unknown }): AppSize | "medium" => sizeOf(prefs).id ?? "medium";

/** Page zoom for it: 1 when unset or unknown. */
export const zoomOf = (prefs: { appSize?: unknown }): number => sizeOf(prefs).zoom;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const scaled = (r: Rect, by: number): Rect => (by === 1 ? r : { x: r.x * by, y: r.y * by, w: r.w * by, h: r.h * by });

/** A box on the page (CSS pixels), in the window's points. */
export const toPoints = (r: Rect, zoom: number): Rect => scaled(r, zoom);

/** A box in the window's points, on the page (CSS pixels). */
export const toPage = (r: Rect, zoom: number): Rect => scaled(r, 1 / zoom);

/** Where macOS's traffic lights end, in points from the window's left edge. */
const LIGHTS_END = 70;

/** How far they reach past what's left of a page's band (`left`, CSS pixels):
 *  the room it keeps clear. They stay their size as the app changes its own. */
export const lightsPast = (left: number, zoom: number): number => Math.max(0, Math.ceil(LIGHTS_END / zoom - left));
