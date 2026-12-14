// Decisions' keys as one quiet chip in its band; the whole list opens under
// it on hover or focus (styles.css .inbox-keys-wrap), and describes the chip
// for screen readers.
export function InboxKeys() {
  return (
    <div className="inbox-keys-wrap">
      <button type="button" className="inbox-keys-chip" aria-describedby="inbox-keys">
        <kbd aria-hidden>j</kbd> <kbd aria-hidden>k</kbd> Keys
      </button>
      <p className="inbox-keys" id="inbox-keys" role="tooltip">
        <kbd>j</kbd> <kbd>k</kbd> move · <kbd>1</kbd> <kbd>a</kbd> pick · <kbd>r</kbd> recommended · <kbd>↵</kbd> send · <kbd>⇧↵</kbd> send all ·{" "}
        <kbd>e</kbd> reply · <kbd>l</kbd> later · <kbd>o</kbd> open
      </p>
    </div>
  );
}
