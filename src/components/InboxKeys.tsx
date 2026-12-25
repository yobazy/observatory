// Decisions' keys as one quiet chip in its band; the whole list opens under
// it on hover or focus (styles.css .inbox-keys-wrap), and describes the chip
// for screen readers. InboxDone is its page with nothing waiting; ForkGlyph
// is Decisions' mark, in the sidebar and the rail.
import { backWhen } from "../nebula/laterTimes";
import { setState } from "../nebula/store";

export function InboxKeys() {
  return (
    <div className="inbox-keys-wrap">
      <button type="button" className="inbox-keys-chip" aria-describedby="inbox-keys">
        <kbd aria-hidden>j</kbd> <kbd aria-hidden>k</kbd> Keys
      </button>
      <p className="inbox-keys" id="inbox-keys" role="tooltip">
        <kbd>j</kbd> <kbd>k</kbd> next, last · <kbd>←</kbd> <kbd>→</kbd> its questions · <kbd>a</kbd> pick · <kbd>2</kbd> <kbd>a</kbd> pick on question 2 · <kbd>n</kbd> something else · <kbd>r</kbd> recommended · <kbd>↵</kbd> send · <kbd>⇧↵</kbd> send all ·{" "}
        <kbd>e</kbd> reply · <kbd>l</kbd> later · <kbd>o</kbd> open
      </p>
    </div>
  );
}

/** Decisions with nothing left: said plainly, with what's put off and a way on. */
export function InboxDone({ later, next, onLater }: { later: number; /** When the first of those is back. */ next: string | undefined; onLater: () => void }) {
  return (
    <div className="inbox-done" role="status">
      <svg className="inbox-done-mark" width="56" height="56" viewBox="0 0 56 56" aria-hidden>
        <circle cx="28" cy="28" r="26" />
        <path d="M17.5 29 25 36.5 39 21" />
      </svg>
      <h2>{later ? "That's all for now" : "Nothing waits on you"}</h2>
      <p>{later && next ? `${later === 1 ? "1 is" : `${later} are`} put off. ${later === 1 ? "It's" : "The first is"} back ${backWhen(next, new Date())}.` : "When a thread asks you to choose, the question lands here."}</p>
      <div className="inbox-done-acts">
        <button className="btn btn-primary" onClick={() => setState({ view: "sessions" })}>
          Back to your threads
        </button>
        {later > 0 && (
          <button className="btn" onClick={onLater}>
            Answer {later === 1 ? "it" : "them"} now
          </button>
        )}
      </div>
    </div>
  );
}

/** A path splitting in two: Decisions. */
export function ForkGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      <path d="M8 2.5v4M8 6.5 4.5 10v3.5M8 6.5l3.5 3.5v3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
