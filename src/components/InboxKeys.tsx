// Decisions' keys as one quiet chip in its band; the whole list opens under
// it on hover or focus (styles.css .inbox-keys-wrap), and describes the chip
// for screen readers. InboxEmpty is its pane with nothing waiting; ForkGlyph
// is Decisions' mark, in the sidebar and the rail.
import { Empty } from "./Marks";

export function InboxKeys() {
  return (
    <div className="inbox-keys-wrap">
      <button type="button" className="inbox-keys-chip" aria-describedby="inbox-keys">
        <kbd aria-hidden>j</kbd> <kbd aria-hidden>k</kbd> Keys
      </button>
      <p className="inbox-keys" id="inbox-keys" role="tooltip">
        <kbd>j</kbd> <kbd>k</kbd> move · <kbd>1</kbd> <kbd>a</kbd> pick · <kbd>1</kbd> <kbd>n</kbd> something else · <kbd>r</kbd> recommended · <kbd>↵</kbd> send · <kbd>⇧↵</kbd> send all ·{" "}
        <kbd>e</kbd> reply · <kbd>l</kbd> later · <kbd>o</kbd> open
      </p>
    </div>
  );
}

/** Decisions with nothing waiting: its icon in a ✓'s green, one sentence, the why on hover. */
export function InboxEmpty() {
  return <Empty className="inbox-empty" icon="fork" mark="good" line="Nothing waits on you. When a thread asks you to choose, the question lands here." title="Threads you answer here show above as they move on." />;
}

/** A path splitting in two: Decisions. */
export function ForkGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      <path d="M8 2.5v4M8 6.5 4.5 10v3.5M8 6.5l3.5 3.5v3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
