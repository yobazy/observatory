// Dictate a reply (S50): a mic in the reply box beside the +. Tap to record,
// tap again to stop; the recording goes to this machine's `POST /transcribe`
// (serve/transcribe.rs), which asks its Whisper server, and the words land
// where the cursor was. Nothing is sent: the reply waits for Send. Hidden
// when the machine has no Whisper server; the keyboard's own dictation
// still works then.
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { noteHeard } from "../nebula/ownWords";
import { flash } from "../nebula/store";
import { track } from "../nebula/metricsDesktop";
import { clock, insertHeard, recordingType, type Anchor } from "./dictationText";
import "./dictation.css";

let offered: Promise<boolean> | null = null;
/** Whether this machine has a Whisper server, asked once a visit. */
const dictationOffered = () => (offered ??= invoke<boolean>("dictation").catch(() => false));

type Phase = { at: "idle" } | { at: "recording"; since: number } | { at: "hearing" };

/** Sends a recording to be heard; the text, or why not. */
async function hear(audio: Blob): Promise<string> {
  const res = await fetch("/transcribe", { method: "POST", body: audio, headers: { "Content-Type": audio.type || "audio/webm" } });
  if (res.status === 503) offered = Promise.resolve(false);
  track("action", "dictation", { ok: res.ok });
  if (!res.ok) throw new Error((await res.text()) || `dictation failed (${res.status})`);
  return ((await res.json()) as { text: string }).text;
}

/** `text` put into the reply box as if typed, so its own change handler
 *  keeps the draft, and the cursor after it. */
function putInBox(box: HTMLTextAreaElement, heard: string, anchor: Anchor | null) {
  const { text, caret } = insertHeard(box.value, heard, anchor);
  noteHeard(heard);
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(box, text);
  box.dispatchEvent(new Event("input", { bubbles: true }));
  box.focus();
  box.setSelectionRange(caret, caret);
}

export function MicButton() {
  const [shown, setShown] = useState(false);
  const [phase, setPhase] = useState<Phase>({ at: "idle" });
  const [, tick] = useState(0);
  const me = useRef<HTMLButtonElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const anchor = useRef<Anchor | null>(null);
  const cancelled = useRef(false);

  useEffect(() => {
    let live = true;
    void dictationOffered().then((on) => live && setShown(on && typeof MediaRecorder !== "undefined"));
    return () => {
      live = false;
    };
  }, []);
  // The seconds, while recording.
  useEffect(() => {
    if (phase.at !== "recording") return;
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, [phase.at]);
  // Leaving the thread mid-recording lets the mic go.
  useEffect(() => () => stop(true), []);

  const box = () => me.current?.closest(".rd-compose")?.querySelector("textarea") ?? null;

  const start = async () => {
    const b = box();
    anchor.current = b ? { start: b.selectionStart, end: b.selectionEnd, text: b.value } : null;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      flash(`The mic isn't available (${err instanceof Error ? err.message : String(err)}). The keyboard's own dictation still works.`);
      return;
    }
    const type = recordingType((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    cancelled.current = false;
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      recorder.current = null;
      if (cancelled.current || !chunks.length) {
        setPhase({ at: "idle" });
        return;
      }
      setPhase({ at: "hearing" });
      const audio = new Blob(chunks, { type: rec.mimeType || type || "audio/webm" });
      void hear(audio)
        .then((text) => {
          const b2 = box();
          if (!/[\p{L}\p{N}]/u.test(text)) flash("Didn't hear any words.");
          else if (b2) putInBox(b2, text, anchor.current);
        })
        .catch((err) => {
          flash(`Couldn't dictate: ${err instanceof Error ? err.message : String(err)}. The keyboard's own dictation still works.`);
          void dictationOffered().then(setShown);
        })
        .finally(() => setPhase({ at: "idle" }));
    };
    recorder.current = rec;
    rec.start();
    setPhase({ at: "recording", since: Date.now() });
  };

  function stop(cancel: boolean) {
    const rec = recorder.current;
    if (!rec || rec.state === "inactive") return;
    cancelled.current = cancel;
    rec.stop();
  }

  if (!shown) return null;
  const recording = phase.at === "recording";
  return (
    <>
      <button
        ref={me}
        type="button"
        className={`rd-mic${recording ? " is-recording" : ""}${phase.at === "hearing" ? " is-hearing" : ""}`}
        onClick={() => (recording ? stop(false) : void start())}
        disabled={phase.at === "hearing"}
        aria-label={recording ? "Stop and put the words in the reply" : phase.at === "hearing" ? "Writing out the recording…" : "Dictate"}
        title={recording ? "Stop" : "Dictate a reply"}
      >
        {recording ? (
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
            <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" />
          </svg>
        ) : (
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <rect x="5.5" y="1.5" width="5" height="8.5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        )}
      </button>
      {phase.at !== "idle" && (
        <div className="rd-dictating" role="status">
          {recording ? (
            <>
              <span className="rd-dictating-dot" aria-hidden />
              <span className="rd-dictating-time">{clock((Date.now() - phase.since) / 1000)}</span>
              <button type="button" className="link-btn rd-dictating-cancel" onClick={() => stop(true)}>
                Cancel
              </button>
            </>
          ) : (
            <span className="rd-dictating-time">Writing it out…</span>
          )}
        </div>
      )}
    </>
  );
}
