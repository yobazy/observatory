// A reply's picture, enlarged where it is: a click on it (or on its path in
// the words) opens it across the pane, with the thread and the reply box
// still there to read and use. ← and → step through every picture in the
// thread, a click on a spot says something about it, and an outside click, Esc or × puts it
// back. Dragging an edge or a lower corner sizes it. The preview (Preview.tsx) is one button away.
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Target } from "../../nebula/comments";
import { fitPicture, type FrameSize, type PictureFit } from "../../nebula/pictureFit";
import { baseName, describe, openPreview, useRev, type PreviewFile } from "../../nebula/preview";
import { dur, ease, reducedMotion } from "../../nebula/reducedMotion";
import { resolve } from "../../nebula/termpaths";
import { CommentBox, CommentPanel, type Spot } from "../Comments";
import { ImageView } from "../PreviewPicture";
import { Where } from "./Md";
import "./enlarged.css";

/** Those of `all` that are still there, once each, in order.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/media/images/gallery/NativeChatImageGallery.tsx */
async function galleryFiles(all: string[], from: string, root: string): Promise<PreviewFile[]> {
  const abs = await resolve(all, root || null);
  const there = await Promise.all(all.map((p, i) => describe(p.startsWith("/") ? p : (abs[i] ?? p), from).catch(() => null)));
  return there.filter((f, i): f is PreviewFile => !!f && there.findIndex((g) => g?.path === f.path) === i);
}

interface Opened {
  /** The one clicked last. */
  file: PreviewFile;
  /** The pictures it steps through when the thread's don't have it. */
  near: string[];
  /** Its button: where it grows from, and goes back to. */
  thumb: HTMLElement;
}

/** The option a picture is of, and picking it from there. */
export interface PictureChoice {
  letter: string;
  label: string;
  on: boolean;
  choose: () => void;
}

/** For whatever shows a reply's pictures: `open` on a click, `big` where the
 *  enlarged one goes, and `at`, the path enlarged. With one enlarged, a click
 *  on another flips to it, and on the same one puts it back. `choiceAt`: the
 *  pictures are options', so it steps through those, says whose each is, and
 *  picks it. */
export function useEnlarged(from: string, choiceAt?: (path: string) => PictureChoice | null): { open: (file: PreviewFile, near: string[], e: MouseEvent<HTMLElement>) => void; big: ReactNode; at: string | null } {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const close = useCallback(() => {
    setOpened(null);
    setAt(null);
  }, []);
  const open = (file: PreviewFile, near: string[], e: MouseEvent<HTMLElement>) => {
    if (at === file.path) return close();
    setAt(file.path);
    setOpened({ file, near, thumb: e.currentTarget });
  };
  const big = opened && <Enlarged opened={opened} path={at ?? opened.file.path} from={from} choice={choiceAt?.(at ?? opened.file.path) ?? null} onAt={setAt} onClose={close} />;
  return { open, big, at };
}

/** What it scrolls in: the thread, or Decisions' card. */
const PANE = ".rd-scroll, .inbox-pane";
const SIZE_KEY = "observatory.pictureSize";
/** The size you last dragged it to, for every picture after, across
 *  launches; null fits each to the pane. */
let dragged: FrameSize | null = null;
try {
  const saved = JSON.parse(localStorage.getItem(SIZE_KEY) ?? "null") as FrameSize | null;
  if (saved && saved.width > 0 && saved.height > 0) dragged = saved;
} catch {
  // A remembered size is a convenience; fit it to the pane.
}
function keepSize() {
  try {
    if (dragged) localStorage.setItem(SIZE_KEY, JSON.stringify(dragged));
    else localStorage.removeItem(SIZE_KEY);
  } catch {
    // Ignore: storage may be unavailable.
  }
}

/** Where it's dragged from, and which way each makes it bigger. */
const HANDLES = [
  { at: "left", x: -1, y: 0 },
  { at: "right", x: 1, y: 0 },
  { at: "bottom", x: 0, y: 1 },
  { at: "corner-left", x: -1, y: 1 },
  { at: "corner", x: 1, y: 1 },
] as const;

/** The Read view's text size zooms its column: how much, for `el` in it.
 *  Read from its style, not from a rect over its offsetWidth (useGlide.ts):
 *  where rects ignore the zoom, that says 1. */
const zoomOf = (el: HTMLElement) => {
  const col = el.closest(".rd-col");
  return (col && parseFloat(getComputedStyle(col).zoom)) || 1;
};

/** `el` moves from where `was` is on screen to its own place. */
function growFrom(el: HTMLElement, was: DOMRect, kind: "view" | "exit") {
  const to = el.getBoundingClientRect();
  if (reducedMotion() || !was.width || !to.width) {
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: dur(kind) });
    return;
  }
  const scale = was.width / to.width;
  // Screen pixels to its own, which the text size may zoom.
  const z = to.width / el.offsetWidth || 1;
  el.animate(
    [{ transformOrigin: "0 0", transform: `translate(${(was.left - to.left) / z}px, ${(was.top - to.top) / z}px) scale(${scale})` }, { transformOrigin: "0 0", transform: "none" }],
    { duration: dur(kind), easing: ease("smooth") },
  );
}

function Enlarged({ opened, path, from, choice, onAt, onClose }: { opened: Opened; path: string; from: string; choice: PictureChoice | null; onAt: (path: string) => void; onClose: () => void }) {
  const { file: clicked, near, thumb } = opened;
  const { gallery = [], root } = useContext(Where);
  const [files, setFiles] = useState<PreviewFile[]>([clicked]);
  const at = files.findIndex((f) => f.path === path);
  const file = { ...(files[at] ?? clicked), from };
  const [rev] = useRev(file);
  const commentField = useRef<HTMLTextAreaElement>(null);
  const [picked, setPicked] = useState<{ target: Target; spot: Spot } | null>(null);
  const hold = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLElement>(null);
  const notes = useRef<HTMLDivElement>(null);
  const was = useRef(thumb.getBoundingClientRect());

  // The rest of the thread's pictures, once each is known to be there.
  useEffect(() => {
    let live = true;
    const ready = (all: string[]) =>
      galleryFiles(all, from, root).then((found) => {
        if (!live) return true;
        const has = found.some((f) => f.path === clicked.path);
        if (has) setFiles(found);
        return has;
      });
    void ready(choice ? near : gallery).then((has) => !has && ready(near));
    return () => {
      live = false;
    };
  }, []);

  // As big as the pane has room for; the size it has while the next loads.
  const natural = useRef(sizeOf(thumb));
  const [fit, setFit] = useState<PictureFit | null>(null);
  const measure = useCallback(() => {
    const el = hold.current;
    if (!el) return;
    const pane = el.closest<HTMLElement>(PANE);
    const own = el.getBoundingClientRect();
    const box = pane?.getBoundingClientRect() ?? own;
    const inset = pane ? parseFloat(getComputedStyle(pane).scrollPaddingBottom) || 0 : 0;
    // Its notes and their Send stay in view under it, over the reply box.
    const under = notes.current?.offsetHeight ?? 0;
    // All in the column's own pixels, which the text size may zoom. Some
    // webviews give rects in it already so, hence `seen`.
    const z = zoomOf(el);
    const seen = own.width / el.offsetWidth || 1;
    const column = { left: own.left / seen, width: el.offsetWidth };
    const room = { left: pane ? box.left / z : column.left, width: pane ? pane.clientWidth / z : column.width, height: ((pane?.clientHeight ?? window.innerHeight * 0.8) - inset) / z - under };
    setFit(fitPicture(natural.current, column, room, !!pane, dragged));
  }, []);
  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    const el = hold.current;
    if (!el) return;
    const watch = new ResizeObserver(measure);
    watch.observe(el.closest(PANE) ?? el);
    if (notes.current) watch.observe(notes.current);
    return () => watch.disconnect();
  }, [measure]);

  // It grows out of the picture you clicked, and comes into view whole.
  const placed = fit !== null;
  useLayoutEffect(() => {
    const el = frame.current;
    if (!placed || !el) return;
    intoView(el);
    el.focus({ preventScroll: true });
    growFrom(el, was.current, "view");
  }, [placed]);

  // A new size, or a first note's row under it: still whole in view. Not
  // while you drag it, or once it's taller than the pane.
  const sizing = useRef(false);
  useLayoutEffect(() => {
    const el = frame.current;
    if (el?.contains(document.activeElement) && !sizing.current && !tallerThanPane(el)) el.scrollIntoView({ block: "nearest" });
  }, [fit]);

  const resize = (to: FrameSize | null) => {
    dragged = to;
    measure();
  };
  const startDrag = (e: ReactPointerEvent<HTMLElement>, dir: { x: number; y: number }) => {
    if (e.button !== 0 || !fit) return;
    e.preventDefault();
    const from = { x: e.clientX, y: e.clientY };
    const start = { width: fit.width, height: fit.height };
    let moved = false;
    const z = zoomOf(e.currentTarget);
    const cursor = getComputedStyle(e.currentTarget).cursor;
    // Keeps the release even when it lands outside the window; the window
    // listeners cover a webview that refuses it.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Keep going on the window listeners alone.
    }
    sizing.current = true;
    setPicked(null);
    document.body.classList.add("is-sizing-picture");
    document.body.style.setProperty("--sizing-cursor", cursor);
    const move = (ev: PointerEvent) => {
      // Centred, so both sides move: twice as far keeps the edge on the pointer.
      const x = (dir.x * 2 * (ev.clientX - from.x)) / z;
      const y = (dir.y * (ev.clientY - from.y)) / z;
      if (!x && !y) return;
      moved = true;
      resize({ width: start.width + x, height: start.height + y });
    };
    const up = () => {
      stopDrag.current = null;
      sizing.current = false;
      document.body.classList.remove("is-sizing-picture");
      document.body.style.removeProperty("--sizing-cursor");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (!moved) return;
      keepSize();
      // Dragged under the reply box: bring the edge you hold back over it.
      const el = frame.current;
      if (el && dir.y) el.scrollIntoView({ block: tallerThanPane(el) ? "end" : "nearest" });
    };
    stopDrag.current = up;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);

  // Another one clicked: straight to it, at its size, with the keys here.
  const shown = useRef(opened);
  useLayoutEffect(() => {
    if (shown.current === opened) return;
    shown.current = opened;
    natural.current = sizeOf(thumb);
    setPicked(null);
    measure();
    frame.current?.focus({ preventScroll: true });
    if (frame.current) intoView(frame.current);
  }, [opened, measure]);

  useEffect(() => {
    // Leave focus and scrolling to the clicked control, especially the reply box.
    const outside = (event: globalThis.MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || frame.current?.contains(target)) return;
      // This gallery's thumbnails already toggle or switch the picture.
      const button = target.closest(".rd-pic");
      if (button && thumb.closest(".rd-pics, .rd-picks")?.contains(button)) return;
      const field = commentField.current;
      if (field && (field.value || field.closest(".comment-box")?.contains(target))) return;
      onClose();
    };
    document.addEventListener("click", outside, true);
    return () => document.removeEventListener("click", outside, true);
  }, [onClose, thumb]);

  const close = () => {
    const big = frame.current?.getBoundingClientRect();
    onClose();
    // Drawn small again by the next frame.
    requestAnimationFrame(() => {
      if (!thumb.isConnected) return;
      thumb.scrollIntoView({ block: "nearest" });
      thumb.focus({ preventScroll: true });
      if (big) growFrom(thumb, big, "exit");
    });
  };
  const step = (by: number) => {
    const next = files[(at + by + files.length) % files.length];
    setPicked(null);
    onAt(next.path);
  };
  const many = at >= 0 && files.length > 1;
  return (
    <div ref={hold} className="rd-big-at">
      <section
        ref={frame}
        className={`rd-big${fit?.picture ? " is-sized" : ""}`}
        tabIndex={-1}
        aria-label={`${baseName(file.path)}, enlarged`}
        style={fit ? ({ width: fit.width, marginLeft: fit.left, "--pic-w": fit.picture && `${fit.picture}px` } as CSSProperties) : undefined}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          // Not the decision's it may be in, whose letters pick an option.
          e.stopPropagation();
          if ((e.target as HTMLElement).closest("textarea, input, select")) return;
          if (e.key === "Escape") close();
          else if (many && e.key === "ArrowLeft") step(-1);
          else if (many && e.key === "ArrowRight") step(1);
          else if (choice && (e.key === "Enter" || e.key.toUpperCase() === choice.letter) && !(e.target as HTMLElement).closest("button")) choice.choose();
          else return;
          e.preventDefault();
        }}
      >
        <header className="rd-big-head">
          {many && (
            <>
              <button className="icon-btn" onClick={() => step(-1)} aria-label="Previous picture" title="Previous (←)">
                ‹
              </button>
              <span className="rd-big-n">
                {at + 1} of {files.length}
              </span>
              <button className="icon-btn" onClick={() => step(1)} aria-label="Next picture" title="Next (→)">
                ›
              </button>
            </>
          )}
          {choice ? (
            <>
              <span className="rd-big-name is-choice" title={file.path}>
                <kbd>{choice.letter}</kbd> {choice.label}
              </span>
              <button className={`btn btn-sm${choice.on ? " is-chosen" : ""}`} aria-pressed={choice.on} onClick={choice.choose} title={`Pick ${choice.letter} (↵). Nothing goes until you send`}>
                {choice.on ? `✓ ${choice.letter} picked` : `Pick ${choice.letter}`}
              </button>
            </>
          ) : (
            <>
              <span className="rd-big-name" title={file.path}>
                {baseName(file.path)}
              </span>
              <span className="hint">Click a spot to comment</span>
            </>
          )}
          <button className="btn btn-sm" onClick={() => (onClose(), void openPreview(files.map((f) => f.path), from, file.path))} title="Open it in the preview, with its tabs and mark-up">
            Open in preview
          </button>
          <button className="icon-btn" onClick={close} aria-label="Shrink the picture" title="Shrink (Esc)">
            ×
          </button>
        </header>
        <div className="rd-big-stage" style={fit ? { height: fit.height } : undefined}>
          <ImageView
            key={file.path}
            file={file}
            rev={rev}
            commenting
            fill={!!fit?.picture}
            onPick={(target, spot) => setPicked({ target, spot })}
            onSize={(width, height) => {
              natural.current = { width, height };
              measure();
            }}
          />
        </div>
        <div
          ref={notes}
          // Send turns itself off, and Clear and Remove go: the keys come
          // back to the frame instead of leaving with them.
          onClick={(e) => (e.target as HTMLElement).closest("button") && frame.current?.focus({ preventScroll: true })}
        >
          <CommentPanel file={file} />
        </div>
        {HANDLES.map((h) => (
          <div
            key={h.at}
            className={`rd-big-size is-${h.at}`}
            title="Drag to resize, double-click to fit"
            onPointerDown={(e) => startDrag(e, h)}
            onDoubleClick={() => {
              resize(null);
              keepSize();
            }}
          />
        ))}
        {picked &&
          // Drawn out of the thread, whose fade at its foot would cut it off;
          // its keys still come through here.
          createPortal(
            <CommentBox
              key={`${picked.spot.x},${picked.spot.y}`}
              path={file.path}
              target={picked.target}
              spot={picked.spot}
              fieldRef={commentField}
              onDone={() => {
                setPicked(null);
                frame.current?.focus({ preventScroll: true });
              }}
            />,
            document.body,
          )}
      </section>
    </div>
  );
}

function tallerThanPane(el: HTMLElement): boolean {
  const pane = el.closest<HTMLElement>(PANE);
  if (!pane) return false;
  const inset = parseFloat(getComputedStyle(pane).scrollPaddingBottom) || 0;
  return el.offsetHeight * zoomOf(el) > pane.clientHeight - inset;
}

/** All of it in view, or from its top when there's more than fits. */
const intoView = (el: HTMLElement) => el.scrollIntoView({ block: tallerThanPane(el) ? "start" : "nearest" });

/** The real size of the picture in `thumb`. */
function sizeOf(thumb: HTMLElement) {
  const img = thumb.querySelector("img");
  return { width: img?.naturalWidth || 1600, height: img?.naturalHeight || 1000 };
}

/** Enlarge the picture at `path` in the reply `el` is in, if that reply
 *  shows it; whether it did. For a click on its path in the words. */
export function enlargeIn(el: Element, path: string): boolean {
  const reply = el.closest(".rd-reply, .rd-card, .rd-you");
  const thumb = [...(reply?.querySelectorAll<HTMLElement>(".rd-pic[data-file]") ?? [])].find((b) => b.dataset.file === path);
  if (!thumb) return false;
  if (thumb.getAttribute("aria-expanded") === "true") reply!.querySelector(".rd-big")?.scrollIntoView({ block: "nearest" });
  else thumb.click();
  return true;
}
