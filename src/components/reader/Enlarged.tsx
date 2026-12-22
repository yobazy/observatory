// A reply's picture, enlarged where it is: a click on it (or on its path in
// the words) opens it across the pane, with the thread and the reply box
// still there to read and use. ← and → step through every picture in the
// thread, a click on a spot says something about it, and Esc or × puts it
// back. The preview (Preview.tsx) is one button away.
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Target } from "../../nebula/comments";
import { fitPicture, type PictureFit } from "../../nebula/pictureFit";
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

/** For whatever shows a reply's pictures: `open` on a click, `big` where the
 *  enlarged one goes, and `at`, the path enlarged. With one enlarged, a click
 *  on another flips to it, and on the same one puts it back. */
export function useEnlarged(from: string): { open: (file: PreviewFile, near: string[], e: MouseEvent<HTMLElement>) => void; big: ReactNode; at: string | null } {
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
  const big = opened && <Enlarged opened={opened} path={at ?? opened.file.path} from={from} onAt={setAt} onClose={close} />;
  return { open, big, at };
}

/** `el` moves from where `was` is on screen to its own place. */
function growFrom(el: HTMLElement, was: DOMRect, kind: "view" | "exit") {
  const to = el.getBoundingClientRect();
  if (reducedMotion() || !was.width || !to.width) {
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: dur(kind) });
    return;
  }
  const scale = was.width / to.width;
  el.animate(
    [{ transformOrigin: "0 0", transform: `translate(${was.left - to.left}px, ${was.top - to.top}px) scale(${scale})` }, { transformOrigin: "0 0", transform: "none" }],
    { duration: dur(kind), easing: ease("smooth") },
  );
}

function Enlarged({ opened, path, from, onAt, onClose }: { opened: Opened; path: string; from: string; onAt: (path: string) => void; onClose: () => void }) {
  const { file: clicked, near, thumb } = opened;
  const { gallery = [], root } = useContext(Where);
  const [files, setFiles] = useState<PreviewFile[]>([clicked]);
  const at = files.findIndex((f) => f.path === path);
  const file = { ...(files[at] ?? clicked), from };
  const [rev] = useRev(file);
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
    void ready(gallery).then((has) => !has && ready(near));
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
    const pane = el.closest<HTMLElement>(".rd-scroll");
    const own = el.getBoundingClientRect();
    const box = pane?.getBoundingClientRect() ?? own;
    const inset = pane ? parseFloat(getComputedStyle(pane).scrollPaddingBottom) || 0 : 0;
    // Its notes and their Send stay in view under it, over the reply box.
    const under = inset + (notes.current?.offsetHeight ?? 0);
    const room = { left: box.left, width: pane?.clientWidth ?? own.width, height: (pane?.clientHeight ?? window.innerHeight * 0.8) - under };
    setFit(fitPicture(natural.current, { left: own.left, width: own.width }, room, !!pane));
  }, []);
  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    const el = hold.current;
    if (!el) return;
    const watch = new ResizeObserver(measure);
    watch.observe(el.closest(".rd-scroll") ?? el);
    if (notes.current) watch.observe(notes.current);
    return () => watch.disconnect();
  }, [measure]);

  // It grows out of the picture you clicked, and comes into view whole.
  const placed = fit !== null;
  useLayoutEffect(() => {
    const el = frame.current;
    if (!placed || !el) return;
    el.scrollIntoView({ block: "nearest" });
    el.focus({ preventScroll: true });
    growFrom(el, was.current, "view");
  }, [placed]);

  // A new size, or a first note's row under it: still whole in view.
  useLayoutEffect(() => {
    if (frame.current?.contains(document.activeElement)) frame.current.scrollIntoView({ block: "nearest" });
  }, [fit]);

  // Another one clicked: straight to it, at its size, with the keys here.
  const shown = useRef(opened);
  useLayoutEffect(() => {
    if (shown.current === opened) return;
    shown.current = opened;
    natural.current = sizeOf(thumb);
    setPicked(null);
    measure();
    frame.current?.focus({ preventScroll: true });
    frame.current?.scrollIntoView({ block: "nearest" });
  }, [opened, measure]);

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
        className="rd-big"
        tabIndex={-1}
        aria-label={`${baseName(file.path)}, enlarged`}
        style={fit ? { width: fit.width, marginLeft: fit.left } : undefined}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          // Not the decision's it may be in, whose letters pick an option.
          e.stopPropagation();
          if ((e.target as HTMLElement).closest("textarea, input, select")) return;
          if (e.key === "Escape") close();
          else if (many && e.key === "ArrowLeft") step(-1);
          else if (many && e.key === "ArrowRight") step(1);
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
          <span className="rd-big-name" title={file.path}>
            {baseName(file.path)}
          </span>
          <span className="hint">Click a spot to comment</span>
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
            onPick={(target, spot) => setPicked({ target, spot })}
            onSize={(width, height) => {
              natural.current = { width, height };
              measure();
            }}
          />
        </div>
        <div ref={notes}>
          <CommentPanel file={file} />
        </div>
        {picked &&
          // Drawn out of the thread, whose fade at its foot would cut it off;
          // its keys still come through here.
          createPortal(
            <CommentBox
              key={`${picked.spot.x},${picked.spot.y}`}
              path={file.path}
              target={picked.target}
              spot={picked.spot}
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
