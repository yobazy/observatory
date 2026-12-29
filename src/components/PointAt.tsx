import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { stripHidden } from "../nebula/hiddenChars";
import { cutPassage } from "../nebula/replyPassage";

type Target = { text: string; box: DOMRect };
const privateField = "input, textarea, [contenteditable=true], [role=textbox], [role=terminal], .xterm, [data-private]";

// Keep a solid layer between the pointer and the app. Even the click
// selecting a destructive button is received only by this layer.
function at(x: number, y: number): Target | null {
  const hit = document.elementsFromPoint(x, y).find(el => !el.closest(".ct-point"));
  if (!hit || hit.closest(privateField)) return null;
  const el = hit.closest<HTMLElement>("button, a, [role=button], img, pre, li, td, p, h1, h2, h3, h4, summary") ??
    (hit instanceof HTMLElement ? hit : hit.parentElement);
  if (!el || el.matches("html, body") || el.querySelector(privateField)) return null;
  const text = stripHidden((el.innerText || el.getAttribute("alt") || el.getAttribute("aria-label") || el.title || "").trim()).text;
  if (!text) return null;
  const { sent, rest } = cutPassage(text);
  return { text: sent + (rest ? "…" : ""), box: el.getBoundingClientRect() };
}

export function PointAt({ insert, cancel }: { insert: (words: string) => void; cancel: () => void }) {
  const [hover, over] = useState<Target | null>(null);
  const [picked, choose] = useState<Target | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { layer.current?.focus({ preventScroll: true }); }, []);
  const target = picked ?? hover;
  return createPortal(<div className="ct-point" ref={layer} tabIndex={-1} role="dialog" aria-label="Point at Observatory"
    onKeyDown={e => {
      e.stopPropagation();
      if (e.key === "Escape") cancel();
      if (e.key === "Tab") {
        const buttons = [...e.currentTarget.querySelectorAll("button")];
        e.preventDefault();
        const n = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(n + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      }
    }}
    onPointerMove={e => { if (!picked && e.target === e.currentTarget) over(at(e.clientX, e.clientY)); }}
    onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget) choose(at(e.clientX, e.clientY)); }}>
    {target && <div className="ct-outline" style={{ top: target.box.top, left: target.box.left, width: target.box.width, height: target.box.height }} />}
    <div className="ct-point-tip" style={target && target.box.top < 110 ? { bottom: 20 } : { top: 20 }}>
      {!picked ? <span>Point at text or a control to quote it</span> : <blockquote>{picked.text}</blockquote>}
      <div className="ct-actions">
        {picked && <button type="button" className="btn btn-sm" onClick={() => insert(picked.text.split("\n").map(l => "> " + l).join("\n") + "\n\n")}>Quote in draft</button>}
        <button type="button" className="link-btn" onClick={cancel}>Cancel · Esc</button>
      </div>
    </div>
  </div>, document.body);
}
