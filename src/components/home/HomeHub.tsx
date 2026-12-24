// Home: finish one decision, pick up one piece of work, or start a new task.
// Decide (Decide.tsx) shows one question at a time, Resume (Resume.tsx) the
// last thing you looked at, and New task is the box Home has always had
// (Home.tsx). It opens on Decide when an answer is waiting, else on Resume;
// once you pick a view, new questions don't take you off it.
import { useEffect, type ComponentProps } from "react";
import { useHomeDraft } from "../../nebula/homeDesk";
import { modalOpen } from "../../nebula/reducedMotion";
import { setState } from "../../nebula/store";
import { watchPresence } from "../../nebula/home/counts";
import { chooseMode, getDesk, newRun, setDesk, useDesk, type Mode } from "../../nebula/home/desk";
import { watchOutgoing } from "../../nebula/home/send";
import { ErrorAlerts } from "../ErrorAlerts";
import { Home } from "../Home";
import { WeekNote } from "../WeekNote";
import { editable } from "../useTyping";
import { Decide } from "./Decide";
import { Resume } from "./Resume";
import { useQueue } from "./useQueue";
import "./homeHub.css";

export function HomeHub<C>(props: ComponentProps<typeof Home<C>>) {
  const queue = useQueue();
  const { mode, stopped } = useDesk();
  const draft = useHomeDraft();
  useEffect(watchPresence, []);
  useEffect(watchOutgoing, []);
  // Coming back to Home: where it opens is asked again, unless you picked
  // it, and a run that had ended starts over once something waits.
  useEffect(() => {
    if (!getDesk().chosen) setDesk({ mode: null });
  }, []);
  const some = queue.due.length > 0;
  useEffect(() => {
    if (queue.reading || mode) return;
    if (some && stopped) newRun();
    setDesk({ mode: some ? "decide" : "resume" });
  }, [queue.reading, mode, some, stopped]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The box has its own Esc.
      if (e.key !== "Escape" || e.defaultPrevented || modalOpen() || getDesk().mode === "new" || editable(e.target)) return;
      setState({ view: "sessions" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const on = (m: Mode) => () => {
    // Asked for again after its run ended: whatever came in since.
    if (m === "decide" && stopped && some) newRun();
    chooseMode(m);
  };
  const tab = (m: Mode, label: string, more?: string) => (
    <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? "is-on" : ""} onClick={on(m)} title={more}>
      {label}
    </button>
  );
  return (
    <section className="usage home" aria-labelledby="home-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="home-title" title="Decide what's waiting, pick up where you left off, or start something new. ⇧⌘H opens and closes it.">
            Home
          </h1>
          <div className="segmented segmented-sm" role="radiogroup" aria-label="On Home">
            {tab("decide", some ? `Decide (${queue.due.length})` : "Decide", "One question at a time, from every thread waiting on you")}
            {tab("resume", "Resume", "The last thing you looked at, and what comes next")}
            {tab("new", draft.trim() ? "New task •" : "New task", draft.trim() ? "What you were writing is still there" : "Say what needs doing")}
          </div>
        </div>
      </header>
      {mode === "new" ? (
        <Home {...props} />
      ) : (
        <div className="usage-body hub-body">
          {mode === "decide" && <Decide queue={queue} onResume={() => chooseMode("resume")} />}
          {mode === "resume" && <Resume onNew={() => chooseMode("new")} />}
          {!mode && (
            <p className="hub-reading" role="status">
              Reading your threads…
            </p>
          )}
          {mode && (
            <div className="hub-alerts">
              <ErrorAlerts onFix={props.onMore} />
              <WeekNote />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
