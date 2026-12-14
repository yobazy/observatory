// Decisions' keys as one quiet chip in its band; the whole list opens under
// it on hover or focus (styles.css .inbox-keys-wrap).
export function InboxKeys() {
  return (
    <div className="inbox-keys-wrap" tabIndex={0}>
      <span className="inbox-keys-chip" aria-hidden>
        <kbd>j</kbd> <kbd>k</kbd> Keys
      </span>
      <p className="inbox-keys" aria-label="Keys">
        <kbd>j</kbd> <kbd>k</kbd> move · <kbd>1</kbd> <kbd>a</kbd> pick · <kbd>r</kbd> recommended · <kbd>↵</kbd> send · <kbd>⇧↵</kbd> send all ·{" "}
        <kbd>e</kbd> reply · <kbd>l</kbd> later · <kbd>o</kbd> open
      </p>
    </div>
  );
}
