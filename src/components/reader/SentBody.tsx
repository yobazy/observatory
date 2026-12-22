// A message you sent, in the Read view: your words, then what it carried as
// attachments (sentParts.ts). A long paste is a chip like the one the reply
// box showed, saying how long it is, and opens in place to show its text;
// pictures are shown as they were; a video is a frame of it, and opens in
// the preview. A picture or video that isn't there any more is a chip with
// its name, so the message still says it carried one. Words that run to
// screens (a brief, a pasted log) show their first lines and open when asked
// (messageFold.ts).
import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { foldsMessage, messageOpen, onMessageOpen, setMessageOpen } from "../../nebula/messageFold";
import { lineCount } from "../../nebula/pastes";
import { sentParts } from "../../nebula/sentParts";
import { loadPasteText, onPasteText, pasteText, type PasteText } from "../../nebula/pasteTexts";
import { useStore } from "../../nebula/store";
import { baseName, openPreview, previewUrl } from "../../nebula/preview";
import { useShown } from "../ReaderAttach";
import { Pictures } from "./Media";
import { Where } from "./Md";
import { readPaste } from "./Pastes";
import "./sent.css";

/** How much of a paste is read, to count it and to show it. */
const READ_BYTES = 200_000;

/** Your words and their attachments. `words` false: only the attachments,
 *  for a row that shows the words its own way (the queue). `fold` is the
 *  message's place in the thread: long words fold, and what you opened
 *  stays open. */
export function SentBody({ text, from, words = true, fold }: { text: string; from: string; words?: boolean; fold?: string | number }) {
  const parts = sentParts(text);
  return (
    <>
      {words && (fold !== undefined && foldsMessage(parts.text) ? <LongWords text={parts.text} n={fold} /> : parts.text)}
      <Pictures paths={parts.pictures} from={from} />
      {(parts.pastes.length > 0 || parts.videos.length > 0 || parts.pictures.length > 0) && (
        <SentFiles pastes={parts.pastes} videos={parts.videos} pictures={parts.pictures} from={from} />
      )}
    </>
  );
}

/** Long words: their first lines, fading out, over "Show full message".
 *  Find opens the one its match is in (ReaderFind.tsx). Folding one again
 *  from below its top brings that top back into view. Words that turn out
 *  to fit, or nearly (a wide window), aren't folded after all: measured as
 *  the row is first drawn, and kept through a resize.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/messages/rows/NativeChatUserMessageFold.tsx */
function LongWords({ text, n }: { text: string; n: string | number }) {
  const id = `${useContext(Where).thread ?? ""}:${n}`;
  const open = useSyncExternalStore(onMessageOpen, () => messageOpen(id));
  const [fits, setFits] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const clip = el.current;
    // Under three lines hidden isn't worth a fold.
    if (clip && !open && !fits && clip.scrollHeight - clip.clientHeight < 3 * parseFloat(getComputedStyle(clip).lineHeight)) setFits(true);
  }, [text, open, fits]);
  if (fits) return <>{text}</>;
  const toggle = () => {
    setMessageOpen(id, !open);
    if (!open) return;
    const row = el.current?.closest<HTMLElement>(".rd-you");
    const view = row?.closest(".rd-scroll");
    if (row && view && row.getBoundingClientRect().top < view.getBoundingClientRect().top) row.scrollIntoView({ block: "start" });
  };
  return (
    <>
      <div ref={el} className={`rd-long${open ? " is-open" : ""}`} data-fold={id}>
        {text}
      </div>
      <button className="rd-long-more" aria-expanded={open} onClick={toggle}>
        {open ? "Show less" : "Show full message"}
      </button>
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
      {open && <PastePeek path={open} from={from} />}
    </div>
  );
}

/** `path`'s text, asked for again when the thread's machine comes back:
 *  a read that failed while it was away left it unknown (pasteTexts.ts). */
function usePasteText(path: string, from: string): PasteText {
  const text = useSyncExternalStore(onPasteText, () => pasteText(path));
  const link = useStore((s) => s.hubs[s.machineOf[from] ?? ""]?.state);
  useEffect(() => {
    void loadPasteText(path, () => readPaste(from, path, READ_BYTES));
  }, [path, from, link]);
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

/** The text opened under the chips; it fills in when it arrives. */
function PastePeek({ path, from }: { path: string; from: string }) {
  const text = usePasteText(path, from);
  if (!text) return null;
  return <pre className="rd-sent-peek">{text}</pre>;
}
