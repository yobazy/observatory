// What a step printed: a failure's last lines at once, the whole of it when
// you ask, read back from the log then (stepOutput.ts). Nothing is fetched or
// drawn until it's open. In Verbose (readDetail.ts) it starts open, and is
// read from the log as it nears the screen, not all at once.
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { failedStep, type TStep } from "../../nebula/transcript";
import { hasOutput, loadOutput, partialNote, type OutputSource, type StepOutputText } from "../../nebula/stepOutput";

/** Where the steps on screen were called, to find their logs: the Read view
 *  gives its thread's session, a subagent's sheet the call that sent it off
 *  too. None (the Inbox, the project chat): what's kept shows, no more. */
export const StepSource = createContext<OutputSource | null>(null);

type Got = { state: "loading" } | { state: "done"; out: StepOutputText } | { state: "failed" };

/** A step's output under its line, behind Show output. A failure opens on
 *  the end of what it printed, with Show full output for the rest; `shown`
 *  (Verbose) opens it, and changing that opens or folds it again.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/lines/NativeChatToolOutput.tsx */
export function StepOutput({ step, shown = false }: { step: TStep; shown?: boolean }) {
  const src = useContext(StepSource);
  const bad = failedStep(step);
  const canLoad = !!src && hasOutput(step);
  const [open, setOpen] = useState(shown || (bad && !!step.detail));
  const [level, setLevel] = useState(shown);
  if (level !== shown) {
    setLevel(shown);
    setOpen(shown || (bad && !!step.detail));
  }
  const [got, setGot] = useState<Got | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const load = () => {
    if (!src) return;
    setGot({ state: "loading" });
    loadOutput(src, step).then(
      (out) => live.current && setGot(out ? { state: "done", out } : { state: "failed" }),
      () => live.current && setGot({ state: "failed" }),
    );
  };
  // Opened without a click: read once it's within a screen or so of view.
  useEffect(() => {
    const el = wrap.current;
    if (!open || !canLoad || got || step.detail || !el) return;
    if (typeof IntersectionObserver === "undefined") return void load();
    const near = new IntersectionObserver(
      (seen) => {
        if (!seen.some((s) => s.isIntersecting)) return;
        near.disconnect();
        load();
      },
      { rootMargin: "600px 0px" },
    );
    near.observe(el);
    return () => near.disconnect();
  }, [open, !!got]);
  const toggle = () => {
    setOpen(!open);
    // What's kept is the end of a failure; anything else is asked for whole.
    if (!open && canLoad && !got && !step.detail) load();
  };
  const text = got?.state === "done" ? got.out.text : step.detail;
  const note = got?.state === "done" ? partialNote(got.out) : null;
  return (
    <>
      <button className="link-btn rd-step-more" onClick={toggle} aria-expanded={open}>
        {open ? "Hide output" : "Show output"}
      </button>
      {open && (
        <div className="rd-out-wrap" ref={wrap}>
          {(!got || got.state === "loading") && text === undefined ? (
            <p className="rd-out-note">Loading the output…</p>
          ) : text !== undefined ? (
            // Focusable, so it scrolls from the keyboard too.
            <pre className={`rd-out${bad ? " is-bad" : ""}`} tabIndex={0}>
              {text || "It printed nothing."}
            </pre>
          ) : null}
          {note && <p className="rd-out-note">{note}</p>}
          {got?.state === "failed" && <p className="rd-out-note">Couldn't load the output.</p>}
          {step.detail && canLoad && !got && (
            <button className="link-btn rd-step-more" onClick={load}>
              Show full output
            </button>
          )}
          {step.detail && got?.state === "loading" && <p className="rd-out-note">Loading the full output…</p>}
        </div>
      )}
    </>
  );
}
