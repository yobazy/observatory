// What a reply shows besides its words: its pictures and videos, and a card
// for the link under the pointer.
import type { Entry } from "../../nebula/transcript";
import { readCard } from "../../nebula/replycard";
import { picturesIn } from "../../nebula/drafts";
import { PreviewImage } from "../PreviewImage";
import { useContext, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../../nebula/client";
import { openInApp } from "../../nebula/openInApp";
import { VOLUME_EVENT, fixInfiniteDuration, keepPlace, keepVolume, placeOf, resumeAt, volumeOf } from "../../nebula/mediaPlace";
import { githubLine, previewFor, previewable, type LinkPreview } from "../../nebula/linkPreview";
import { baseName, openPreview, previewUrl } from "../../nebula/preview";
import { useShowable, type Showable } from "../ReaderAttach";
import { useEnlarged } from "./Enlarged";
import { Where } from "./Md";

export function useGallery(entries: Entry[]) {
  // Every picture the thread shows, in order, for the preview to step
  // through; the same list while the same pictures, so replies don't redraw.
  const pictures = useMemo(
    () => [...new Set(entries.flatMap((e) => {
      const named = e.kind === "claude" ? readCard(e.text).images : e.kind === "you" ? picturesIn(e.text).map((p) => p.path) : [];
      return e.images ? [...named, ...e.images] : named;
    }))],
    [entries],
  );
  return useMemo(() => pictures, [pictures.join("\n")]);
}

/** The images a reply names, shown in it; a click enlarges one where
 *  it is (Enlarged.tsx), for ← and → to step through the thread's.
 *  `small`: beside an option, or in Decisions' list. */
export function Pictures({
  paths,
  from,
  pair = null,
  small = false,
}: {
  paths: string[];
  from: string;
  pair?: [string, string] | null;
  small?: boolean;
}) {
  const { root } = useContext(Where);
  const { open: enlarge, big, at } = useEnlarged(from);
  const ready = useShowable(paths, from, root || null);
  if (!ready.length) return null;
  const thumb = (p: Showable) => ({
    className: "rd-pic",
    "data-file": p.file.path,
    "aria-expanded": at === p.file.path,
    onClick: (e: MouseEvent<HTMLElement>) => enlarge(p.file, ready.map((r) => r.path), e),
    title: at === p.file.path ? "Shrink it" : `Enlarge ${p.path}`,
  });
  const src = ({ file }: Showable) => previewUrl(file.path, 0, false, file.machine);
  // Before and after side by side, at the same size, to compare.
  const two = pair?.map((p) => ready.find((r) => r.path === p));
  if (two?.every((p) => !!p))
    return (
      <div className="rd-pics is-pair">
        {big}
        {two.map((p, i) => (
          <figure key={p!.path}>
            <button {...thumb(p!)}>
              <PreviewImage src={src(p!)} alt={i ? "After" : "Before"} />
            </button>
            <figcaption>{i ? "After" : "Before"}</figcaption>
          </figure>
        ))}
      </div>
    );
  return (
    <div className={`rd-pics${small ? " is-small" : ""}`}>
      {big}
      {ready.map((p) => (
        <button key={p.path} {...thumb(p)}>
          <PreviewImage src={src(p)} alt={baseName(p.path)} />
        </button>
      ))}
    </div>
  );
}

/** A video in a reply: it picks up where you left it at the speed you had,
 *  shares one volume and mute with every other, says how long a screen
 *  recording really is, and lets go of its decoder when it leaves. One
 *  that won't play offers your default app instead.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/editor/document-media/MediaViewer.tsx */
function ThreadVideo({ path, machine }: { path: string; machine?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const shared = volumeOf(localStorage);
    v.volume = shared.volume;
    v.muted = shared.muted;
    const onVolume = () => {
      const now = volumeOf(localStorage);
      if (now.volume === v.volume && now.muted === v.muted) return;
      keepVolume({ volume: v.volume, muted: v.muted }, localStorage);
      window.dispatchEvent(new Event(VOLUME_EVENT));
    };
    // Another video's volume changed: this one follows.
    const onShared = () => {
      const now = volumeOf(localStorage);
      if (v.volume !== now.volume) v.volume = now.volume;
      if (v.muted !== now.muted) v.muted = now.muted;
    };
    let stopFixing = () => {};
    let settled = false;
    // Loading resets the speed to normal, so it comes back with the place.
    const onMeta = () => {
      stopFixing = fixInfiniteDuration(v, () => {
        settled = true;
        const saved = placeOf(path, localStorage);
        if (!saved) return;
        v.playbackRate = saved.rate;
        const at = resumeAt(saved.time, v.duration);
        if (at) v.currentTime = at;
      });
    };
    const save = () => {
      if (settled && !Number.isNaN(v.duration)) keepPlace(path, { time: v.ended ? 0 : v.currentTime, rate: v.playbackRate }, localStorage);
    };
    v.addEventListener("volumechange", onVolume);
    window.addEventListener(VOLUME_EVENT, onShared);
    v.addEventListener("loadedmetadata", onMeta, { once: true });
    v.addEventListener("pause", save);
    v.addEventListener("ratechange", save);
    v.src = previewUrl(path, 0, false, machine);
    return () => {
      stopFixing();
      save();
      v.removeEventListener("volumechange", onVolume);
      window.removeEventListener(VOLUME_EVENT, onShared);
      v.removeEventListener("loadedmetadata", onMeta);
      v.removeEventListener("pause", save);
      v.removeEventListener("ratechange", save);
      // Frees the decoder: a paused video still holds one.
      v.pause();
      v.removeAttribute("src");
      v.load();
    };
  }, [path, machine]);
  if (failed)
    return (
      <p className="rd-video-failed" role="alert">
        This video won't play here{machine ? `: it's on ${machine}, at ${path}.` : ". "}
        {!machine && (
          <button className="link-btn" onClick={() => void openInApp(path)}>
            Open in default app
          </button>
        )}
      </p>
    );
  return <video ref={ref} controls playsInline preload="metadata" aria-label={baseName(path)} onError={() => setFailed(true)} />;
}

/** The videos a reply names, ready to play in it; Open puts one in the
 *  preview, bigger. */
export function Videos({ paths, from }: { paths: string[]; from: string }) {
  const ready = useShowable(paths, from);
  if (!ready.length) return null;
  return (
    <div className="rd-pics">
      {ready.map(({ path, file }) => (
        <figure key={path} className="rd-video">
          <ThreadVideo path={file.path} machine={file.machine} />
          <figcaption>
            <span title={path}>{baseName(path)}</span>
            <button className="btn btn-sm" onClick={() => void openPreview([file.path], from)} title="Open in the preview">
              Open
            </button>
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

/** How a link's card is fetched: by link_preview.rs, or made up in the
 *  browser preview. */
const fetchCard = (url: string): Promise<LinkPreview | null> =>
  isPreview() ? import("../../nebula/mockThread").then((m) => m.mockLinkPreview(url)) : invoke<LinkPreview | null>("link_preview", { url });

/** A card for the GitHub or web link under the pointer, after a short
 *  pause: what it is, from the link's own page. Public links only, and
 *  nothing at all when it can't be fetched.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/links/previews/NativeChatLinkPeek.tsx */
export function LinkPeek({ scroller }: { scroller: React.RefObject<HTMLDivElement | null> }) {
  const [card, setCard] = useState<{ got: LinkPreview; left: number; top: number; above: boolean } | null>(null);
  useEffect(() => {
    const el = scroller.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    let over: HTMLAnchorElement | null = null;
    let wait = 0;
    const onOver = (e: PointerEvent) => {
      const a = (e.target as HTMLElement).closest?.<HTMLAnchorElement>("a[href]");
      if (!a || a === over || e.pointerType === "touch") return;
      const href = a.getAttribute("href") ?? "";
      if (!previewable(href)) return;
      over = a;
      window.clearTimeout(wait);
      wait = window.setTimeout(() => {
        void previewFor(href, fetchCard).then((got) => {
          if (over !== a || !got) return;
          const at = a.getBoundingClientRect();
          const box = host.getBoundingClientRect();
          const above = at.bottom + 170 > box.bottom;
          setCard({
            got,
            left: Math.max(12, Math.min(at.left - box.left, box.width - 340)),
            top: above ? at.top - box.top - 8 : at.bottom - box.top + 8,
            above,
          });
        });
      }, 450);
    };
    const onOut = (e: PointerEvent) => {
      if (!over || over.contains(e.relatedTarget as Node | null)) return;
      over = null;
      window.clearTimeout(wait);
      setCard(null);
    };
    const onScroll = () => setCard(null);
    el.addEventListener("pointerover", onOver);
    el.addEventListener("pointerout", onOut);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearTimeout(wait);
      el.removeEventListener("pointerover", onOver);
      el.removeEventListener("pointerout", onOut);
      el.removeEventListener("scroll", onScroll);
    };
  }, [scroller]);
  if (!card) return null;
  const { got } = card;
  const line = got.kind === "github" ? githubLine(got) : "";
  return (
    <div className={`rd-peek${card.above ? " is-above" : ""}`} style={{ left: card.left, top: card.top }} role="tooltip">
      <p className="rd-peek-site">{got.site}</p>
      <p className="rd-peek-title">{got.title}</p>
      {line && <p className={`rd-peek-state is-${got.state ?? "none"}`}>{line}</p>}
      {got.description && <p className="rd-peek-about">{got.description}</p>}
    </div>
  );
}
