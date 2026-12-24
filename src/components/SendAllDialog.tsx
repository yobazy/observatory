// What Send all is about to say, thread by thread, before it goes: most of
// the cards aren't on screen, and an answer sent can't be taken back.
import { useEffect, useRef, useState } from "react";
import { Scrim } from "./Scrim";
import { useEscape } from "./Dialogs";
import { tabLoop } from "./launch/useTabLoop";
import type { SaidLine } from "../nebula/bulkAnswers";
import "./sendAll.css";

/** The ↵ that closed the list, held a little long or pressed twice, is for
 *  nothing under it: the caret goes back to a card's reply box, where ↵ sends
 *  that card. Swallowed until a fresh press at least a second later. */
function hushEnter() {
  const until = Date.now() + 1000;
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    if (!e.repeat && Date.now() >= until) return window.removeEventListener("keydown", onKey, true);
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("keydown", onKey, true);
}

/** ⇧↵ pressed twice opens the list and would press its Send: no ↵ counts this
 *  soon after it opens, or after one that didn't. */
const UNREAD_MS = 700;

export interface AboutToGo {
  key: string;
  name: string;
  project: string;
  lines: SaidLine[];
  /** It changed, or its thread went on, while you read this. */
  gone: boolean;
}

export function SendAllDialog({ rows, onSend, onClose }: { rows: AboutToGo[]; onSend: (keys: string[]) => void; onClose: () => void }) {
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const send = useRef<HTMLButtonElement>(null);
  useEscape(onClose, false);
  const dialog = useRef<HTMLDivElement>(null);
  const quietFrom = useRef(Date.now());
  useEffect(() => send.current?.focus(), []);
  const going = rows.filter((r) => !r.gone && !left.has(r.key)).map((r) => r.key);
  // Send went dead under the keys, with every row out: they stay in here.
  useEffect(() => {
    if (!going.length && !dialog.current?.contains(document.activeElement)) dialog.current?.focus();
  }, [going.length]);
  const toggle = (k: string) =>
    setLeft((s) => {
      const next = new Set(s);
      if (!next.delete(k)) next.add(k);
      return next;
    });
  return (
    <Scrim returnFocus onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialog}
        // A click on its words keeps Tab in here.
        tabIndex={-1}
        className="dialog send-all"
        role="dialog"
        aria-modal="true"
        aria-labelledby="send-all-title"
        // The ⇧↵ that opened this, still held down, mustn't press Send too.
        onKeyDown={(e) => {
          tabLoop(e);
          if (e.key !== "Enter") return;
          if (Date.now() - quietFrom.current < UNREAD_MS) quietFrom.current = Date.now();
          else if (!e.repeat) quietFrom.current = 0;
          if (e.repeat || quietFrom.current) return e.preventDefault();
          // Just ticked or unticked one: ↵ still sends.
          if (e.target instanceof HTMLInputElement && going.length) {
            e.preventDefault();
            hushEnter();
            onSend(going);
          }
        }}
      >
        <h2 id="send-all-title">{rows.every((r) => r.gone) ? "Nothing left to send" : rows.length === 1 ? "Send this answer?" : `Send these ${rows.length} answers?`}</h2>
        <ul className="send-all-list" tabIndex={-1}>
          {rows.map((r) => (
            <li key={r.key}>
              <label className={`send-all-row${r.gone || left.has(r.key) ? " is-out" : ""}`}>
                <input type="checkbox" checked={!r.gone && !left.has(r.key)} disabled={r.gone} onChange={() => toggle(r.key)} />
                <span className="send-all-text">
                  <span className="send-all-top">
                    <b>{r.name}</b>
                    {r.project && <span>{r.project}</span>}
                    {r.gone && <span className="send-all-gone">changed just now, not sent</span>}
                  </span>
                  {r.lines.map((l, i) => (
                    <span key={i} className="send-all-line">
                      {l.asked && <span className="send-all-asked">{l.asked} </span>}
                      <span className="send-all-said">→ {l.said}</span>
                    </span>
                  ))}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <footer className="dialog-foot">
          <span className="hint">Untick one to leave it here</span>
          {/* detail 0: pressed with a key, not the mouse. */}
          <button type="button" className="btn" onClick={(e) => (e.detail === 0 && hushEnter(), onClose())}>
            Cancel
          </button>
          <button ref={send} type="button" className="btn btn-primary" disabled={!going.length} onClick={(e) => (e.detail === 0 && hushEnter(), onSend(going))}>
            {going.length === 1 ? "Send 1 answer" : going.length ? `Send ${going.length} answers` : "Send"}
          </button>
        </footer>
      </div>
    </Scrim>
  );
}
