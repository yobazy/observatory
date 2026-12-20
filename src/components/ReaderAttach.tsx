// What a reply carries, over its box: the pictures and videos its text
// names, as a drop or the Files list puts them in. On the web (a phone, say)
// a button there sends a photo or video from this device to the machine the
// thread runs on, and its path goes in the reply the same way; a mic beside
// it dictates (web/Dictation.tsx).
import { useEffect, useRef, useState } from "react";
import { IS_WEB } from "../nebula/client";
import { VIDEO, addToDraft, picturesIn } from "../nebula/drafts";
import { shellQuote } from "../nebula/dropfiles";
import { baseName, describe, openPreview, previewUrl } from "../nebula/preview";
import { flash } from "../nebula/store";
import { upload } from "../web/uploads";
import { MicButton } from "../web/Dictation";
import "../web/attach.css";

/** Those of `paths` that are there to show: the preview serves a file
 *  once it's been described. */
export function useShowable(paths: string[]): string[] {
  const [ready, setReady] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void Promise.all(paths.map((p) => describe(p).then(() => p, () => null))).then((got) => {
      if (live) setReady(got.filter((p): p is string => !!p));
    });
    return () => {
      live = false;
    };
  }, [paths.join("\n")]);
  return ready;
}

/** The pictures and videos your reply names, shown over the box as
 *  attached. × takes one out. */
export function Attached({ draft, from, onRemove }: { draft: string; from: string; onRemove: (token: string) => void }) {
  const named = [...picturesIn(draft), ...picturesIn(draft, VIDEO)];
  const ready = useShowable(named.map((p) => p.path));
  const shown = named.filter((p) => ready.includes(p.path));
  return (
    <>
      {IS_WEB && <AttachButton agent={from} />}
      {IS_WEB && <MicButton key={from} />}
      {shown.length > 0 && (
        <div className="rd-attached" aria-label="Attached pictures and videos">
          {shown.map((p) => (
            <span key={p.path} className="rd-attached-pic">
              <button className="rd-pic" onClick={() => void openPreview(shown.map((x) => x.path), from, p.path)} title={`Open ${p.path}`}>
                {VIDEO.test(p.path) ? (
                  // A frame from its start stands in for a thumbnail.
                  <video src={`${previewUrl(p.path)}#t=0.1`} muted playsInline preload="metadata" aria-label={baseName(p.path)} />
                ) : (
                  <img src={previewUrl(p.path)} alt={baseName(p.path)} />
                )}
              </button>
              <button className="rd-attached-x" onClick={() => onRemove(p.token)} aria-label={`Take ${baseName(p.path)} out of the reply`}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </>
  );
}

/** + in the box's corner: the device's photo picker (or camera), each file
 *  sent up and its path added to the reply. */
function AttachButton({ agent }: { agent: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(0);
  const send = async (files: File[]) => {
    setSending(files.length);
    let sent = 0;
    for (const file of files) {
      try {
        addToDraft(agent, shellQuote(await upload(file)));
        sent++;
      } catch (err) {
        flash(`Couldn't attach ${file.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
      setSending((n) => n - 1);
    }
    if (sent) flash(sent === 1 ? "Attached it to your reply" : `Attached ${sent} files to your reply`);
  };
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*,video/*"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) void send(files);
        }}
      />
      <button
        className={`rd-attach${sending ? " is-sending" : ""}`}
        onClick={() => input.current?.click()}
        disabled={sending > 0}
        aria-label={sending ? "Attaching…" : "Attach photos or videos"}
        title="Attach photos or videos"
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
        </svg>
      </button>
    </>
  );
}
