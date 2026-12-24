import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { DOUBLE_MS, hushClicks } from "./hushClicks";
import { Scrim } from "./Scrim";
import { useTopEscape } from "./useTopEscape";

export type TextDialogSpec = {
  kind: "text";
  title: string;
  label: string;
  initial: string;
  multiline?: boolean;
  submit: string;
  /** A line under the field, e.g. what happens to the text. */
  note?: string;
  onSubmit: (v: string) => Promise<void>;
  /** A second thing to do with the text, beside the main one. */
  alt?: { label: string; title?: string; onSubmit: (v: string) => Promise<void>; /** Works with the field empty too. */ free?: boolean };
};

/** onConfirm resolving `false` keeps the dialog: it has put up another. */
export type ConfirmDialogSpec = {
  kind: "confirm";
  title: string;
  message: string;
  confirm: string;
  /** Not destructive: the confirm button is the primary one. */
  safe?: boolean;
  /** A tick box under the message; onConfirm hears whether it's ticked. */
  tick?: { label: string; on: boolean };
  onConfirm: (ticked: boolean) => Promise<boolean | void>;
};

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useEscape(onClose: () => void, busy: boolean) {
  useTopEscape(() => !busy && onClose());
}

export function TextDialog({ d, onClose }: { d: TextDialogSpec; onClose: () => void }) {
  const [text, setText] = useState(d.initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEscape(onClose, busy);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);

  const submit = async (alt = false) => {
    if ((!text.trim() && !(alt && d.alt?.free)) || busy) return;
    setBusy(true);
    try {
      await (alt && d.alt ? d.alt.onSubmit : d.onSubmit)(text.trim());
      onClose();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form
        className="dialog dialog-narrow"
        role="dialog"
        aria-modal="true"
        aria-labelledby="row-dialog-title"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2 id="row-dialog-title">{d.title}</h2>
        {d.multiline ? (
          <textarea
            ref={field}
            className="task-box"
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.metaKey) {
                e.preventDefault();
                void submit();
              }
            }}
            aria-label={d.label}
          />
        ) : (
          <input ref={field} className="setting-input run-input" value={text} onChange={(e) => setText(e.target.value)} aria-label={d.label} spellCheck={false} />
        )}
        {d.note && <p className="dialog-note">{d.note}</p>}
        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}
        <footer className="dialog-foot">
          <span className="hint">
            {d.multiline && (
              <>
                <kbd>⌘</kbd>
                <kbd>↵</kbd> to send
              </>
            )}
          </span>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          {d.alt && (
            <button type="button" className="btn" onClick={() => void submit(true)} disabled={busy || (!text.trim() && !d.alt.free)} title={d.alt.title}>
              {d.alt.label}
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy || !text.trim()}>
            {d.submit}
          </button>
        </footer>
      </form>
    </Scrim>
  );
}

export function ConfirmDialog({ d, onClose }: { d: ConfirmDialogSpec; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [ticked, setTicked] = useState(d.tick?.on ?? false);
  const [error, setError] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  // Still the click that opened it, when that was a double one: not yet an
  // answer, nor a click outside. A follow-up question starts over.
  const since = useRef(0);
  useLayoutEffect(() => {
    since.current = Date.now();
  }, [d]);
  const tooSoon = (e: MouseEvent) => e.detail > 0 && Date.now() - since.current < DOUBLE_MS;
  const answered = (e: MouseEvent) => {
    if (e.detail > 0) hushClicks(e);
    onClose();
  };
  useEscape(onClose, busy);
  // Focus lands on Cancel: Enter on a destructive dialog shouldn't delete.
  // Again for a follow-up question, once its buttons are live.
  useEffect(() => {
    if (!busy) cancel.current?.focus();
  }, [d, busy]);

  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && !busy && !tooSoon(e) && onClose()}>
      <div className="dialog dialog-narrow" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-body">
        <h2 id="confirm-title">{d.title}</h2>
        <p id="confirm-body" className="dialog-body">
          {d.message}
        </p>
        {d.tick && (
          <label className="field-check">
            <input type="checkbox" checked={ticked} disabled={busy} onChange={(e) => setTicked(e.target.checked)} />
            {d.tick.label}
          </label>
        )}
        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}
        <footer className="dialog-foot">
          <span className="hint" />
          <button ref={cancel} type="button" className="btn" onClick={(e) => !tooSoon(e) && answered(e)} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={`btn ${d.safe ? "btn-primary" : "btn-danger"}`}
            disabled={busy}
            onClick={async (e) => {
              if (tooSoon(e)) return;
              setBusy(true);
              try {
                if ((await d.onConfirm(ticked)) !== false) return answered(e);
                // It put up another question in this same dialog, which
                // must answer to Cancel and Escape like the first did.
                setError(null);
                setBusy(false);
              } catch (e) {
                setError(errText(e));
                setBusy(false);
              }
            }}
          >
            {d.confirm}
          </button>
        </footer>
      </div>
    </Scrim>
  );
}
