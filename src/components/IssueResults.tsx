// New task's GitHub lookup: while the task box holds a pasted issue or pull
// request link, `#123`, or `#` and words, the matching items show under it.
// Picking one fills the task from it (issues.ts) and links the thread to it.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { openExternal } from "../nebula/browser";
import { findItems, itemDetail } from "../nebula/issueLookup";
import { parseIssueQuery, type GhItem, type GhItemDetail } from "../nebula/issues";

const DEBOUNCE_MS = 250;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error: /, "");

export interface IssuePicker {
  /** The query the box holds, or null when it's an ordinary task. */
  active: boolean;
  items: GhItem[];
  loading: boolean;
  error: string | null;
  at: number;
  setAt: (i: number) => void;
  /** The item being read in full, once picked. */
  reading: GhItem | null;
  pick: (item: GhItem) => void;
  /** The item the thread will be linked to. */
  linked: GhItem | null;
  unlink: () => void;
  /** Arrows, Enter and Escape over the list; true when it took the key. */
  onKeyDown: (e: KeyboardEvent) => boolean;
}

/** The lookup for task text `task` in the repo at `path`. `onFill` gets the
 *  picked item in full, to fill the task from. */
export function useIssuePicker(task: string, path: string | null, onFill: (d: GhItemDetail) => void): IssuePicker {
  const query = useMemo(() => parseIssueQuery(task), [task]);
  const key = query ? JSON.stringify(query) : null;
  const [items, setItems] = useState<GhItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [reading, setReading] = useState<GhItem | null>(null);
  const [linked, setLinked] = useState<GhItem | null>(null);
  const fill = useRef(onFill);
  fill.current = onFill;

  // Another project's repo: what was linked belonged to the last one.
  useEffect(() => setLinked(null), [path]);

  const active = !!query && !!path && key !== dismissed;
  useEffect(() => {
    setAt(0);
    setError(null);
    if (!active || !query || !path) {
      setItems([]);
      setLoading(false);
      return;
    }
    let stale = false;
    setLoading(true);
    const timer = setTimeout(() => {
      findItems(path, query)
        .then((found) => !stale && setItems(found))
        .catch((e) => {
          if (stale) return;
          setItems([]);
          setError(errText(e));
        })
        .finally(() => !stale && setLoading(false));
    }, DEBOUNCE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
    // `key` stands for `query`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, path, active]);

  const pick = (item: GhItem) => {
    if (!path || reading) return;
    setReading(item);
    setError(null);
    itemDetail(path, item)
      .then((d) => {
        setLinked(d);
        fill.current(d);
      })
      .catch((e) => setError(`Couldn't read #${item.number}: ${errText(e)}`))
      .finally(() => setReading(null));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!active || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return false;
    if (e.key === "Escape") {
      // Closes the list, not the dialog.
      e.preventDefault();
      e.stopPropagation();
      setDismissed(key);
      return true;
    }
    if (!items.length) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setAt((i) => (i + step + items.length) % items.length);
      return true;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      pick(items[Math.min(at, items.length - 1)]);
      return true;
    }
    return false;
  };

  return { active, items, loading, error, at, setAt, reading, pick, linked, unlink: () => setLinked(null), onKeyDown };
}

const kindLabel = (i: GhItem) => (i.kind === "pr" ? (i.isDraft ? "Draft PR" : "PR") : "Issue");

/** The list under the task box, while it's asking GitHub. */
export function IssueResults({ picker }: { picker: IssuePicker }) {
  const { active, items, loading, error, at, setAt, reading, pick } = picker;
  if (!active && !reading && !error) return null;
  return (
    <div className="issue-results" role="listbox" id="issue-results" aria-label="Issues and pull requests" aria-busy={loading}>
      {reading ? (
        <p className="palette-empty" role="status">
          Reading #{reading.number}…
        </p>
      ) : error ? (
        <p className="palette-empty issue-error" role="alert">
          {error}
        </p>
      ) : loading && !items.length ? (
        <p className="palette-empty" role="status">
          Asking GitHub…
        </p>
      ) : !items.length ? (
        <p className="palette-empty">No open issue or pull request matches.</p>
      ) : (
        items.map((item, i) => (
          <div
            key={item.url}
            role="option"
            aria-selected={i === at}
            className={`palette-item issue-item${i === at ? " is-hover" : ""}`}
            onMouseMove={() => setAt(i)}
            // Keep the task box focused, so the keys still work after a click.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(item)}
            title={item.url}
          >
            <span className="issue-num">#{item.number}</span>
            <span className="palette-detail issue-title">{item.title}</span>
            <span className={`issue-kind is-${item.kind}${item.state === "OPEN" ? "" : " is-shut"}`}>
              {item.state === "OPEN" ? kindLabel(item) : `${kindLabel(item)}, ${item.state.toLowerCase()}`}
            </span>
          </div>
        ))
      )}
    </div>
  );
}

/** What the thread will be linked to, with a way to drop the link. */
export function IssueLinked({ picker }: { picker: IssuePicker }) {
  const { linked, unlink } = picker;
  if (!linked) return null;
  return (
    <p className="dialog-note issue-linked">
      Linked to{" "}
      <button type="button" className="link-btn" onClick={() => void openExternal(linked.url)} title={linked.url}>
        {linked.kind === "pr" ? "pull request" : "issue"} #{linked.number}
      </button>
      {linked.kind === "issue" ? ", which a drafted pull request will close. " : ". "}
      <button type="button" className="link-btn" onClick={unlink}>
        Unlink
      </button>
    </p>
  );
}
