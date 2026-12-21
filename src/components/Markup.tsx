// A screenshot to mark up and send to an agent: arrows, boxes, a pen and
// words over it, a note, and Send. Taken from the browser tab (WebKit's own
// snapshot of the page) or the preview (a snapshot of that part of the
// window). The finished PNG goes to the system's temp folder (markup.rs),
// where a thread may read it, and its path to the agent.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../nebula/client";
import { recipients } from "../nebula/comments";
import { enqueue } from "../nebula/queue";
import { flash, useAppState } from "../nebula/store";
import {
  COLORS,
  drawShapes,
  fitScale,
  isMark,
  markupPrompt,
  type Pt,
  type Shape,
  type Tool,
} from "../nebula/markup";
import { Scrim } from "./Scrim";

export interface MarkupSource {
  /** The picture, as a URL an <img> can load. */
  src: string;
  /** What it's of, for the prompt: "the page at http://localhost:5173/". */
  what: string;
  /** Who it goes to first: the agent that made or started it. */
  from?: string;
}

/** Take a picture of a browser tab's page, by its webview's label, or of an element (part of the app's
 *  own window, the preview), to mark up. */
export async function capture(target: string | HTMLElement): Promise<string> {
  if (isPreview()) return demoShot();
  const rect =
    typeof target === "string"
      ? null
      : (() => {
          const r = target.getBoundingClientRect();
          return { x: r.left, y: r.top, w: r.width, h: r.height };
        })();
  const png = await invoke<ArrayBuffer>("snapshot", { label: typeof target === "string" ? target : "main", rect });
  return URL.createObjectURL(new Blob([png], { type: "image/png" }));
}

const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: "arrow", label: "Arrow", key: "a" },
  { id: "box", label: "Box", key: "b" },
  { id: "pen", label: "Pen", key: "p" },
  { id: "text", label: "Text", key: "t" },
];

export function MarkupDialog({ source, onClose }: { source: MarkupSource; onClose: () => void }) {
  const state = useAppState();
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [draft, setDraftState] = useState<Shape | null>(null);
  // The mark being drawn, read at pointerup even before React re-renders.
  const drafting = useRef<Shape | null>(null);
  const setDraft = (d: Shape | null) => {
    drafting.current = d;
    setDraftState(d);
  };
  const [tool, setTool] = useState<Tool>("arrow");
  const [color, setColor] = useState<string>(COLORS[0]);
  const [typing, setTyping] = useState<{ at: Pt; screen: { x: number; y: number }; text: string } | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const who = useMemo(() => recipients(source.from), [source.from, state.agents, state.selectedSession]);
  const [to, setTo] = useState<string | null>(null);
  const agent = who.find((a) => a.id === to) ?? who[0];
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = new Image();
    el.onload = () => setImg(el);
    el.onerror = () => flash("Couldn't read the screenshot");
    el.src = source.src;
  }, [source.src]);

  // Fit the picture to the stage; marks are kept in its own pixels.
  useLayoutEffect(() => {
    const box = stage.current;
    if (!box || !img) return;
    const fit = () => {
      const s = Math.min(1, (box.clientWidth - 32) / img.naturalWidth, (box.clientHeight - 32) / img.naturalHeight);
      setView({ w: Math.round(img.naturalWidth * s), h: Math.round(img.naturalHeight * s) });
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    return () => watch.disconnect();
  }, [img]);
  const scale = img && view.w ? view.w / img.naturalWidth : 1;

  // Redraw the marks over the picture as they change.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !img || !view.w) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(view.w * dpr);
    c.height = Math.round(view.h * dpr);
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    drawShapes(ctx, draft ? [...shapes, draft] : shapes, scale * dpr, img.naturalWidth);
  }, [shapes, draft, view, img, scale]);

  const at = (e: React.PointerEvent): Pt => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };

  const undo = useCallback(() => setShapes((s) => s.slice(0, -1)), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("textarea, input, select")) {
        if (e.key === "Escape" && typing) {
          e.stopPropagation();
          setTyping(null);
        }
        return;
      }
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if (e.metaKey && e.key === "z") {
        e.preventDefault();
        undo();
      } else if (!e.metaKey && !e.ctrlKey) {
        const t = TOOLS.find((x) => x.key === e.key);
        if (t) setTool(t.id);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, undo, typing]);

  const commitText = () => {
    if (typing?.text.trim()) setShapes((s) => [...s, { kind: "text", color, at: typing.at, text: typing.text.trim() }]);
    setTyping(null);
  };

  const send = async () => {
    if (!img || !agent) return;
    setBusy(true);
    try {
      // The picture at its own size, or smaller to stay in budget, with the marks.
      const k = fitScale(img.naturalWidth, img.naturalHeight);
      const out = document.createElement("canvas");
      out.width = Math.max(1, Math.floor(img.naturalWidth * k));
      out.height = Math.max(1, Math.floor(img.naturalHeight * k));
      const ctx = out.getContext("2d")!;
      ctx.drawImage(img, 0, 0, out.width, out.height);
      drawShapes(ctx, shapes, k, img.naturalWidth);
      const png = out.toDataURL("image/png");
      const path = isPreview() ? "/tmp/observatory-markups/markup-demo.png" : await invoke<string>("save_markup", { png });
      const how = await enqueue(agent, markupPrompt(source.what, path, shapes.length, notes));
      flash(how === "sent" ? `Sent the screenshot to ${agent.name}` : `${agent.name} is mid-turn: the screenshot goes when it ends`);
      onClose();
    } catch (e) {
      flash(`Couldn't send it: ${e instanceof Error ? e.message : String(e)}`);
      setBusy(false);
    }
  };

  return (
    <Scrim className="scrim-markup" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog markup" role="dialog" aria-modal="true" aria-label="Mark up a screenshot">
        <header className="markup-bar" role="toolbar" aria-label="Marks">
          <div className="segmented segmented-sm" role="radiogroup" aria-label="Tool">
            {TOOLS.map((t) => (
              <button
                key={t.id}
                role="radio"
                aria-checked={tool === t.id}
                className={tool === t.id ? "is-on" : ""}
                onClick={() => setTool(t.id)}
                title={`${t.label} (${t.key.toUpperCase()})`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="markup-colors" role="radiogroup" aria-label="Colour">
            {COLORS.map((c) => (
              <button
                key={c}
                role="radio"
                aria-checked={color === c}
                aria-label={c}
                className={`markup-swatch${color === c ? " is-on" : ""}`}
                style={{ background: c }}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
          <button className="btn btn-sm" onClick={undo} disabled={!shapes.length} title="Undo (⌘Z)">
            Undo
          </button>
          <button className="link-btn" onClick={() => setShapes([])} disabled={!shapes.length}>
            Clear
          </button>
          <span className="markup-what" title={source.what}>
            {source.what}
          </span>
          <button className="icon-btn" onClick={onClose} aria-label="Close" title="Close (Esc)">
            ×
          </button>
        </header>
        <div ref={stage} className="markup-stage">
          {img && view.w > 0 && (
            <div className="markup-picture" style={{ width: view.w, height: view.h }}>
              <img src={source.src} alt="" draggable={false} />
              <canvas
                ref={canvas}
                className={`markup-canvas is-${tool}`}
                style={{ width: view.w, height: view.h }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  const p = at(e);
                  if (tool === "text") {
                    commitText();
                    setTyping({ at: p, screen: { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY }, text: "" });
                    return;
                  }
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // A synthetic press (scripts/drive drag) has no pointer to capture.
                  }
                  setDraft(tool === "pen" ? { kind: "pen", color, points: [p] } : { kind: tool, color, from: p, to: p });
                }}
                onPointerMove={(e) => {
                  const d = drafting.current;
                  if (!d) return;
                  const p = at(e);
                  setDraft(d.kind === "pen" ? { ...d, points: [...d.points, p] } : d.kind === "text" ? d : { ...d, to: p });
                }}
                onPointerUp={() => {
                  const d = drafting.current;
                  if (d && isMark(d)) setShapes((s) => [...s, d]);
                  setDraft(null);
                }}
              />
              {typing && (
                <input
                  className="markup-text"
                  autoFocus
                  value={typing.text}
                  style={{ left: typing.screen.x, top: typing.screen.y, color }}
                  onChange={(e) => setTyping({ ...typing, text: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && commitText()}
                  onBlur={commitText}
                  placeholder="Type, then ↵"
                  aria-label="Words on the picture"
                />
              )}
            </div>
          )}
          {!img && <p className="fpv-empty">Taking the picture…</p>}
        </div>
        <footer className="markup-foot">
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Anything to say with it (optional)"
            rows={2}
            aria-label="Notes"
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.metaKey) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="markup-send">
            {who.length > 0 ? (
              <label className="comment-to">
                To
                <select value={agent?.id ?? ""} onChange={(e) => setTo(e.target.value)}>
                  {who.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="hint">No task in this project to send to.</span>
            )}
            <button className="btn btn-primary" onClick={() => void send()} disabled={!agent || !img || busy} title="Send (⌘↵)">
              {busy ? "Sending…" : shapes.length ? `Send with ${shapes.length} ${shapes.length === 1 ? "mark" : "marks"}` : "Send"}
            </button>
          </div>
        </footer>
      </div>
    </Scrim>
  );
}

/** The browser preview's stand-in picture: the demo page, drawn. */
function demoShot(): Promise<string> {
  const c = document.createElement("canvas");
  c.width = 1200;
  c.height = 760;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#f6f7fb";
  ctx.fillRect(0, 0, 1200, 760);
  ctx.fillStyle = "#3d5bd9";
  ctx.fillRect(0, 0, 1200, 64);
  ctx.fillStyle = "#fff";
  ctx.font = "600 22px system-ui";
  ctx.fillText("Storefront · Checkout", 28, 40);
  ctx.fillStyle = "#fff";
  ctx.fillRect(28, 92, 760, 600);
  ctx.fillRect(816, 92, 356, 300);
  ctx.fillStyle = "#1b2233";
  ctx.fillRect(840, 320, 308, 48);
  return Promise.resolve(c.toDataURL("image/png"));
}

const OPEN = "observatory:markup";

/** Open the mark-up dialog on `source`, from anywhere. */
export function openMarkup(source: MarkupSource) {
  window.dispatchEvent(new CustomEvent<MarkupSource>(OPEN, { detail: source }));
}

/** Take a picture of `target` and open it to mark up, saying so if it can't. */
export async function markUp(target: string | HTMLElement, what: string, from?: string) {
  try {
    openMarkup({ src: await capture(target), what, from });
  } catch (e) {
    flash(`Couldn't take the picture: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Mount once: the dialog, when something opens it. */
export function MarkupHost() {
  const [source, setSource] = useState<MarkupSource | null>(null);
  useEffect(() => {
    const show = (e: Event) => setSource((e as CustomEvent<MarkupSource>).detail);
    window.addEventListener(OPEN, show);
    return () => window.removeEventListener(OPEN, show);
  }, []);
  if (!source) return null;
  return (
    <MarkupDialog
      key={source.src}
      source={source}
      onClose={() => {
        if (source.src.startsWith("blob:")) URL.revokeObjectURL(source.src);
        setSource(null);
      }}
    />
  );
}

export function CameraGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden>
      <path
        d="M2.5 5.2c0-.7.6-1.2 1.2-1.2h1.6l1-1.5h3.4l1 1.5h1.6c.7 0 1.2.5 1.2 1.2v6.6c0 .7-.5 1.2-1.2 1.2H3.7c-.6 0-1.2-.5-1.2-1.2V5.2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8.4" r="2.3" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}
