// A second webview laid over the app's page: the in-app browser
// (browser.rs) and HTML previews (mockup.rs). Being drawn above the app, it
// would hide any menu or dialog under it, so this keeps it where its stage
// is, and hides it, frozen as a picture, while something is over it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../nebula/client";
import { overlaps, type Box } from "../nebula/browserText";

/** Anything drawn over the app that the webview, drawn above the app, would hide. */
const OVERLAYS =
  ".scrim, .gate, .welcome, .notice, .menu, [role='menu'], [role='dialog'], [role='listbox'], .fpv-card, .files-panel, .comment-box, .palette, .cli-update, .live-pop, .status-pop, .insp-scrim, .inspector.is-sheet";

/** Whether a menu, dialog or card is over `box` right now. */
function coveredAt(box: Box): boolean {
  for (const el of document.querySelectorAll<HTMLElement>(OVERLAYS)) {
    const r = el.getBoundingClientRect();
    if (r.width && r.height && overlaps(box, { x: r.left, y: r.top, w: r.width, h: r.height })) return true;
  }
  return false;
}

const boundsOf = (el: HTMLElement): Box => {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
};

export interface NativeView {
  /** The webview's label, for its snapshot. */
  label: string;
  /** The command that moves or hides it. */
  place: string;
  /** What else that command is told: which tab. */
  args?: Record<string, unknown>;
  /** Whether its view is the one on screen. */
  shown: boolean;
  /** What it shows: a change opens it again. */
  nav: string | number;
  /** Open it at `bounds`, or null when there's nothing new to open. */
  open: (bounds: Box) => Promise<unknown> | null;
}

/** Keep the webview over `stage`: its place, and whether it shows. Returns
 *  the picture standing in for it while it's hidden under something. */
export function useNativeView(stage: React.RefObject<HTMLDivElement | null>, view: NativeView): string | null {
  const { label, place: placeCmd, shown, nav } = view;
  const args = useRef(view.args);
  args.current = view.args;
  const opener = useRef(view.open);
  opener.current = view.open;
  const [frozen, setFrozen] = useState<string | null>(null);
  const last = useRef("");
  const covering = useRef(false);
  const freezing = useRef<Promise<void> | null>(null);
  // A new picture replaces the old one's blob, which goes.
  const freeze = useCallback((url: string | null) => {
    setFrozen((old) => {
      if (old && old !== url) URL.revokeObjectURL(old);
      return url;
    });
  }, []);

  const place = useCallback(async () => {
    const el = stage.current;
    if (!el || isPreview()) return;
    const bounds = boundsOf(el);
    const covered = shown && coveredAt(bounds);
    const visible = shown && !covered && bounds.w > 0 && bounds.h > 0;
    if (covered && !covering.current) {
      // Freeze it as it is, then hide the live page under the picture.
      covering.current = true;
      freezing.current = Promise.race([
        invoke<ArrayBuffer>("snapshot", { label, rect: null }).catch(() => null),
        new Promise<null>((done) => setTimeout(() => done(null), 160)),
      ]).then((png) => {
        if (png && covering.current) freeze(URL.createObjectURL(new Blob([png], { type: "image/png" })));
        freezing.current = null;
      });
    } else if (!covered && covering.current) {
      covering.current = false;
    }
    if (freezing.current) await freezing.current;
    const key = JSON.stringify({ bounds, visible });
    if (key === last.current) return;
    last.current = key;
    await invoke(placeCmd, { ...args.current, bounds, visible }).catch(() => {});
    // Live again: drop the picture once the page is back over it.
    if (visible) setTimeout(() => !covering.current && freeze(null), 60);
  }, [stage, shown, freeze, label, placeCmd]);

  // Going somewhere: the first time makes the webview.
  useEffect(() => {
    const el = stage.current;
    if (!el || isPreview()) return;
    const bounds = boundsOf(el);
    const opening = opener.current(bounds);
    if (!opening) return;
    last.current = JSON.stringify({ bounds, visible: true });
    void opening.then(() => place());
  }, [nav, stage, place]);

  // Follow the stage as the window and the panes around it change, and
  // anything opening over it.
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    let frame = 0;
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => void place());
    };
    soon();
    const sizes = new ResizeObserver(soon);
    sizes.observe(el);
    sizes.observe(document.body);
    const dom = new MutationObserver(soon);
    dom.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", soon);
    // Panes slide; a slow check catches what no observer sees.
    const slow = setInterval(soon, 700);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      dom.disconnect();
      window.removeEventListener("resize", soon);
      clearInterval(slow);
    };
  }, [stage, place]);

  // Out of sight when its view isn't: another file in front, the preview closed.
  useEffect(
    () => () => {
      last.current = "";
      freeze(null);
      if (!isPreview()) void invoke(placeCmd, { ...args.current, bounds: { x: 0, y: 0, w: 1, h: 1 }, visible: false }).catch(() => {});
    },
    [placeCmd, freeze],
  );
  return frozen;
}
