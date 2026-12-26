// Puts the app's size (appSize.ts) on this window's page, and says what it is
// now, for whoever has to turn page pixels into window points. In the browser
// preview and the web build, the browser has its own zoom, so it stays 1.
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { IS_WEB } from "../web/platform.ts";
import { lightsPast } from "./appSize.ts";

const RAIL = 40;

let zoom = 1;
let wanted = 1;

const watching = new Set<() => void>();

/** Hear when it changes (useAppZoom.ts); returns how to stop. */
export function onAppZoom(heard: () => void): () => void {
  watching.add(heard);
  return () => void watching.delete(heard);
}

/** The page's zoom right now. */
export const appZoom = (): number => zoom;

/** Draw this window's page at `next`. */
export async function setAppZoom(next: number): Promise<void> {
  if (next === wanted || IS_WEB || !("__TAURI_INTERNALS__" in globalThis)) return;
  wanted = next;
  try {
    await getCurrentWebview().setZoom(next);
  } catch (e) {
    console.warn("Couldn't change the app's size:", e);
    if (wanted === next) wanted = zoom;
    return;
  }
  // Another pick landed while this one was on its way.
  if (wanted !== next) return;
  zoom = next;
  const root = document.documentElement.style;
  root.setProperty("--lights-past-rail", `${lightsPast(RAIL, next)}px`);
  root.setProperty("--lights-past-edge", `${lightsPast(4, next)}px`);
  for (const heard of watching) heard();
  // What was laid out while the zoom was changing measures again.
  window.dispatchEvent(new Event("resize"));
}
