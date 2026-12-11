import { useState } from "react";
import { threadPlace, type ReviewThread } from "../nebula/prReview";
import { openLink } from "./Run";
import { useEscape } from "./Dialogs";
import { Scrim } from "./Scrim";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The first line of what a thread asks, for a one-line row. */
const gist = (t: ReviewThread) => t.comments[0]?.body.trim().split("\n")[0] ?? "";

/** Mark resolved: the threads Address review sent that are still open now
 *  the agent has pushed. Ones GitHub says have changed lines start ticked;
 *  nothing is resolved until you say so. */
export function ResolveDialog({
  number,
  threads,
  onResolve,
  onClose,
}: {
  number: number;
  threads: ReviewThread[];
  onResolve: (picked: ReviewThread[]) => Promise<void>;
  onClose: () => void;
}) {
  const [ticked, setTicked] = useState(() => new Set(threads.filter((t) => t.outdated).map((t) => t.id)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscape(onClose, busy);
  const toggle = (id: string) =>
    setTicked((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const n = ticked.size;

  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="resolve-title"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          onResolve(threads.filter((t) => ticked.has(t.id))).then(onClose, (err) => {
            setError(errText(err));
            setBusy(false);
          });
        }}
      >
        <h2 id="resolve-title">Mark threads on #{number} resolved?</h2>
        <p className="dialog-note">
          The agent has pushed since you sent it these. Tick the ones it addressed; check its reply for which it did. The
          ticked ones start where GitHub says the lines they're on have changed.
        </p>
        <ul className="park-list resolve-list">
          {threads.map((t) => (
            <li key={t.id}>
              <label className="field-check" title={t.comments.map((c) => `@${c.author}: ${c.body}`).join("\n\n")}>
                <input type="checkbox" checked={ticked.has(t.id)} onChange={() => toggle(t.id)} />
                <span className="resolve-place">{threadPlace(t)}</span>
                <span className="park-name resolve-gist">{gist(t)}</span>
                <span className="park-meta">{t.outdated ? "lines changed" : `@${t.comments[0]?.author ?? "someone"}`}</span>
              </label>
              {t.comments[0]?.url && (
                <button type="button" className="link-btn resolve-view" onClick={() => void openLink(t.comments[0].url)} title="Open this thread on GitHub">
                  View
                </button>
              )}
            </li>
          ))}
        </ul>
        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}
        <footer className="dialog-foot">
          <span className="hint" />
          <button type="button" className="btn" onClick={onClose} disabled={busy} title="Keep offering these until you decide">
            Not now
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy} title={n ? undefined : "Stop offering these; they stay open on GitHub"}>
            {busy ? "Resolving…" : n === 0 ? "Resolve none" : n === 1 ? "Resolve 1 thread" : `Resolve ${n} threads`}
          </button>
        </footer>
      </form>
    </Scrim>
  );
}
