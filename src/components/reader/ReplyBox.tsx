// The box you write a reply in, with its pickers: `/` at the start for
// commands and skills, `@` for files (↑ ↓ move, ↵ or Tab choose, Esc shuts
// one until the text changes). The Read view's reply box and a queued
// message open to edit are both one.
import { useEffect, useLayoutEffect, useMemo, useState, type ClipboardEvent, type KeyboardEvent, type RefObject } from "react";
import { choose, tokenAt, type Pick } from "../../nebula/pickers";
import { PickerMenu, usePicks } from "./Pickers";

export function ReplyBox(p: {
  box: RefObject<HTMLTextAreaElement | null>;
  root: string;
  text: string;
  caret: number;
  onType: (text: string, caret: number) => void;
  onCaret: (at: number) => void;
  placeholder: string;
  /** Nothing can be sent from it now: what's in it stays, greyed. */
  disabled?: boolean;
  label?: string;
  /** The Read view's own box, which other parts of the app look for. */
  composer?: boolean;
  suggestion?: boolean;
  /** Keys the pickers didn't take; `picking` while one is open. */
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>, picking: boolean) => void;
  onPaste?: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
}) {
  const { text, box } = p;
  // WebKit can size an empty field to one row even when its suggestion
  // wraps. Measure it as text without touching the draft or its selection.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || text || !p.composer || !p.suggestion) return;
    let width = 0;
    const measure = () => {
      // Phone hints stay on one line with an ellipsis (web/chat.css).
      if (el.closest(".app.is-phone")) {
        width = 0;
        el.style.height = "";
        return;
      }
      if (width === el.offsetWidth) return;
      width = el.offsetWidth;
      const probe = el.cloneNode(false) as HTMLTextAreaElement;
      probe.removeAttribute("data-composer");
      probe.style.cssText = `position:absolute;visibility:hidden;width:${width}px;height:0;min-height:0;overflow:hidden`;
      probe.value = p.placeholder;
      el.after(probe);
      el.style.height = `${probe.scrollHeight + probe.offsetHeight - probe.clientHeight}px`;
      probe.remove();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      el.style.height = "";
    };
  }, [box, text, p.placeholder, p.composer, p.suggestion]);
  const [pickAt, setPickAt] = useState(0);
  const [pickShut, setPickShut] = useState<string | null>(null);
  const token = useMemo(() => (pickShut === text ? null : tokenAt(text, p.caret)), [text, p.caret, pickShut]);
  const offered = usePicks(p.root, token);
  const picking = !p.disabled && !!token && offered.length > 0;
  useEffect(() => setPickAt(0), [token?.kind, token?.query]);
  const pickIt = (pk: Pick) => {
    if (!token) return;
    const next = choose(text, token, pk.name);
    p.onType(next.text, next.caret);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(next.caret, next.caret);
    });
  };
  return (
    <>
      {picking && token && <PickerMenu kind={token.kind} picks={offered} at={pickAt} onChoose={pickIt} onHover={setPickAt} />}
      <textarea
        ref={box}
        data-composer={p.composer || undefined}
        rows={2}
        value={text}
        disabled={p.disabled}
        placeholder={p.placeholder}
        aria-label={p.label ?? "Reply"}
        aria-autocomplete="list"
        aria-expanded={picking}
        aria-controls={picking ? "rd-picker" : undefined}
        aria-activedescendant={picking ? `rd-pick-${pickAt}` : undefined}
        onChange={(e) => p.onType(e.target.value, e.target.selectionStart)}
        onSelect={(e) => p.onCaret(e.currentTarget.selectionStart)}
        onPaste={p.onPaste}
        onKeyDown={(e) => {
          if (picking && !e.nativeEvent.isComposing) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setPickAt((i) => (i + step + offered.length) % offered.length);
              return;
            }
            if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.metaKey && !e.altKey) {
              e.preventDefault();
              pickIt(offered[pickAt] ?? offered[0]);
              return;
            }
            if (e.key === "Escape") {
              // The first rung of Esc: the picker shuts, nothing else.
              e.preventDefault();
              e.stopPropagation();
              setPickShut(text);
              return;
            }
          }
          p.onKeyDown?.(e, picking);
        }}
      />
    </>
  );
}
