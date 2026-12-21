// A message you sent, in the Read view: your words, then what it carried as
// attachments (sentParts.ts). A long paste is a chip like the one the reply
// box showed, saying how long it is, and opens in place to show its text;
// pictures are shown as they were; a video is a frame of it, and opens in
// the preview. A picture or video that isn't there any more is a chip with
// its name, so the message still says it carried one.
import { useEffect, useState } from "react";
import { lineCount } from "../../nebula/pastes";
import { sentParts } from "../../nebula/sentParts";
import { baseName, openPreview, previewUrl } from "../../nebula/preview";
import { useShown } from "../ReaderAttach";
import { Pictures } from "./Media";
import { readPaste } from "./Pastes";
import "./sent.css";

/** How much of a paste is read, to count it and to show it. */
const READ_BYTES = 200_000;

/** What each paste's file holds, as far as it's read; null when it's gone. */
const texts = new Map<string, string | null>();

/** Your words and their attachments. `words` false: only the attachments,
 *  for a row that shows the words its own way (the queue). */
export function SentBody({ text, from, words = true }: { text: string; from: string; words?: boolean }) {
  const parts = sentParts(text);
  return (
    <>
      {words && parts.text}
      <Pictures paths={parts.pictures} from={from} />
      {(parts.pastes.length > 0 || parts.videos.length > 0 || parts.pictures.length > 0) && (
        <SentFiles pastes={parts.pastes} videos={parts.videos} pictures={parts.pictures} from={from} />
      )}
    </>
  );
}

/** What `text` reads as, without the paths SentBody shows as attachments. */
export const sentWords = (text: string) => sentParts(text).text;

function SentFiles({ pastes, videos, pictures, from }: { pastes: string[]; videos: string[]; pictures: string[]; from: string }) {
  const media = useShown([...videos, ...pictures], from);
  const [open, setOpen] = useState<string | null>(null);
  const fileAt = (path: string) => media.ready.find((r) => r.path === path)?.file;
  // A picture that's there, Pictures shows; one that isn't is named here.
  const gone = media.settled ? [...videos, ...pictures].filter((p) => !fileAt(p)) : [];
  const shownVideos = videos.filter((p) => fileAt(p));
  return (
    <div className="rd-sent-files">
      {(pastes.length > 0 || shownVideos.length > 0 || gone.length > 0) && (
        <div className="rd-sent-chips">
          {pastes.map((path) => (
            <PasteChip key={path} path={path} from={from} open={open === path} onToggle={() => setOpen((o) => (o === path ? null : path))} />
          ))}
          {shownVideos.map((path) => {
            const file = fileAt(path)!;
            return (
              <button key={path} className="rd-pic rd-sent-video" onClick={() => void openPreview(shownVideos, from, file.path)} title={`Open ${path}`}>
                {/* A frame from its start stands in for a thumbnail. */}
                <video src={`${previewUrl(file.path, 0, false, file.machine)}#t=0.1`} muted playsInline preload="metadata" aria-label={baseName(path)} />
                <span className="rd-sent-play" aria-hidden>
                  ▶
                </span>
              </button>
            );
          })}
          {gone.map((path) => (
            <span key={path} className="rd-sent-chip is-gone" title={`${path} isn't there any more`}>
              {baseName(path)}
            </span>
          ))}
        </div>
      )}
      {open && <PastePeek path={open} />}
    </div>
  );
}

function usePasteText(path: string, from: string): string | null | undefined {
  const [text, setText] = useState(() => texts.get(path));
  useEffect(() => {
    if (texts.has(path)) return setText(texts.get(path));
    let live = true;
    void readPaste(from, path, READ_BYTES)
      .catch(() => null)
      .then((got) => {
        texts.set(path, got);
        if (live) setText(got);
      });
    return () => {
      live = false;
    };
  }, [path, from]);
  return text;
}

function PasteChip({ path, from, open, onToggle }: { path: string; from: string; open: boolean; onToggle: () => void }) {
  const text = usePasteText(path, from);
  const lines = text ? lineCount(text) : 0;
  const more = !!text && text.length >= READ_BYTES;
  const label =
    text === null ? "Pasted text · not on this machine any more" : text === undefined ? "Pasted text" : `Pasted text · ${lines.toLocaleString("en-US")}${more ? "+" : ""} ${lines === 1 && !more ? "line" : "lines"}`;
  return (
    <button className={`rd-sent-chip${text === null ? " is-gone" : ""}`} onClick={onToggle} disabled={text === null} aria-expanded={open} title={text === null ? path : open ? "Hide the text" : "Show the text"}>
      <span aria-hidden className="rd-paste-icon">
        ¶
      </span>
      {label}
    </button>
  );
}

function PastePeek({ path }: { path: string }) {
  const text = texts.get(path);
  if (!text) return null;
  return <pre className="rd-sent-peek">{text}</pre>;
}
