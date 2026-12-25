import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { capture } from "./Markup";
import { flash } from "../nebula/store";
import "./designCanvas.css";

type Point = { x: number; y: number };
type Card = Point & { id: string; scope: string; name: string; note: string; image?: ArrayBuffer };
type Props = { tab: string; scope: string; disabled: boolean; label: string };

// Per-card transactions keep unrelated edits intact across tabs. No image or
// note ever crosses the preview webview boundary on restore.
function store(scope: string, action?: Card | { remove: string }): Promise<Card[]> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("observatory.design.canvas", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("cards", { keyPath: "id" }).createIndex("scope", "scope");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      try {
        const tx = db.transaction("cards", action ? "readwrite" : "readonly");
        const cards = tx.objectStore("cards");
        tx.onabort = () => reject(tx.error);
        if (action) {
          if ("remove" in action) cards.delete(action.remove);
          else cards.put(action);
        }
        const rows = action ? null : cards.index("scope").getAll(scope);
        tx.oncomplete = () => resolve(rows?.result ?? []);
      } catch (e) { reject(e); }
      finally { db.close(); }
    };
  });
}

function Photo({ image, name }: { image: ArrayBuffer; name: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(new Blob([image], { type: "image/png" }));
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [image]);
  return <img alt={name} draggable={false} src={url || undefined} />;
}

export function DesignCanvas(props: Props) {
  return <Canvas key={JSON.stringify([props.tab, props.scope])} {...props} />;
}

function Canvas({ tab, scope, disabled, label }: Props) {
  const [items, setItems] = useState<Card[] | null>(null);
  const [busy, setBusy] = useState(false);
  const live = useRef(false);
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  async function open(pin: boolean) {
    if (busy || !scope) return;
    setBusy(true);
    try {
      let image: ArrayBuffer | undefined;
      if (pin) {
        const url = await capture(tab);
        try {
          const response = await fetch(url);
          if (!response.ok) throw Error("Capture unavailable");
          image = await response.arrayBuffer();
        } finally { URL.revokeObjectURL(url); }
      }
      const rows = await store(scope);
      if (!live.current) return;
      if (image) {
        const card = createCard(scope, rows, label, image);
        await store(scope, card);
        rows.push(card);
      }
      if (live.current) setItems(rows);
    } catch (e) { flash("Couldn't open or save this canvas. " + String(e)); }
    finally { if (live.current) setBusy(false); }
  }
  return <>
    <button className="btn btn-sm" disabled={busy || !scope} onClick={() => void open(false)}>Canvas</button>
    <button className="btn btn-sm" disabled={busy || disabled || !scope}
      title={disabled ? "Switch to Preview to pin a screenshot" : "Save this screenshot locally on the canvas"}
      onClick={() => void open(true)}>Pin view</button>
    {items && createPortal(<Board initial={items} scope={scope} close={() => setItems(null)} />, document.body)}
  </>;
}

function createCard(scope: string, rows: Card[], name: string, image?: ArrayBuffer): Card {
  let slot = 0;
  while (rows.some(row => Math.abs(slot % 3 * 416 - row.x) < 400 && Math.abs(Math.floor(slot / 3) * 436 - row.y) < 420)) slot++;
  return { scope, id: crypto.randomUUID(), name, image, note: "", x: slot % 3 * 416, y: Math.floor(slot / 3) * 436 };
}

const clamp = (z: number) => Math.max(.05, Math.min(3, z));
function Board({ initial, scope, close }: { initial: Card[]; scope: string; close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id?: string; from: Point; pointer: number } | null>(null);
  const [cards, setCards] = useState(initial);
  const [remove, setRemove] = useState("");
  const [view, move] = useState({ x: 24, y: 24, z: 1 });
  const [pending, setPending] = useState(0);
  const [failed, setFailed] = useState(false);
  function fit(rows: Card[]) {
    const el = area.current;
    if (!el || !rows.length) return move({ x: 24, y: 24, z: 1 });
    const x = Math.min(...rows.map(c => c.x)), y = Math.min(...rows.map(c => c.y));
    const w = Math.max(...rows.map(c => c.x)) + 384 - x;
    const h = Math.max(...rows.map(c => c.y)) + 406 - y;
    const z = clamp(Math.min(1, (el.clientWidth-48)/w, (el.clientHeight-48)/h));
    move({ x: (el.clientWidth-w*z)/2-x*z, y: (el.clientHeight-h*z)/2-y*z, z });
  }
  useLayoutEffect(() => {
    modal.current?.showModal();
    fit(initial);
  }, [initial]);
  function zoom(factor: number, x = area.current!.clientWidth/2, y = area.current!.clientHeight/2) {
    move(v => {
      const z = clamp(v.z * factor);
      return { z, x: x-(x-v.x)*z/v.z, y: y-(y-v.y)*z/v.z };
    });
  }
  const scheduled = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const writes = useRef(Promise.resolve());
  function save(item: Card | { remove: string }, delay = 0) {
    const id = "remove" in item ? item.remove : item.id;
    const prior = scheduled.current.get(id);
    if (prior) {
      clearTimeout(prior);
      setPending(n => n - 1);
    }
    setPending(n => n+1);
    // Coalesce typing and preserve write order, including a later deletion.
    scheduled.current.set(id, setTimeout(() => {
      scheduled.current.delete(id);
      writes.current = writes.current.then(async () => { await store(scope, item); })
        .catch(() => setFailed(true)).finally(() => setPending(n => n-1));
    }, delay));
  }
  function change(card: Card, patch: Partial<Card>, persist = true) {
    const next = { ...card, ...patch };
    setCards(list => list.map(c => c.id === card.id ? next : c));
    if (persist) save(next, 250);
  }
  function finish() {
    const card = cards.find(c => c.id === drag.current?.id);
    if (card) save(card);
    drag.current = null;
  }
  return <dialog className="dialog design-board" role="dialog" aria-label="Design canvas" ref={modal}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { if (pending || failed) e.preventDefault(); }} onClose={close}>
    <header>
      <strong>Canvas</strong>
      <button className="btn btn-sm" onClick={() => {
        const card = createCard(scope, cards, "Note");
        save(card);
        setCards([...cards, card]);
        fit([...cards, card]);
      }}>Add note</button>
      <button className="btn btn-sm" aria-label="Zoom out" onClick={() => zoom(.8)}>−</button>
      <button className="btn btn-sm" title="Reset zoom" onClick={() => zoom(1/view.z)}>{Math.round(view.z*100)}%</button>
      <button className="btn btn-sm" aria-label="Zoom in" onClick={() => zoom(1.25)}>+</button>
      <button className="btn btn-sm" onClick={() => fit(cards)}>Fit</button>
      <span role="status" className="hint">{failed ? "Some changes couldn’t be saved. Check storage." : pending ? "Saving…" : "Saved on this Mac"}</span>
      <button className="btn btn-sm" disabled={!!pending} onClick={() => modal.current?.close()}>{failed ? "Close anyway" : "Done"}</button>
    </header>
    <div className="design-plane" ref={area}
      onWheel={e => {
        const r = e.currentTarget.getBoundingClientRect();
        zoom(Math.exp(-e.deltaY*.002), e.clientX-r.left, e.clientY-r.top);
      }}
      onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest("input,button,textarea")) return;
        const id = (e.target as Element).closest("article")?.id;
        const at = cards.find(c => c.id === id) ?? view;
        const ratio = id ? view.z : 1;
        drag.current = { id, pointer: e.pointerId, from: { x: at.x-e.clientX/ratio, y: at.y-e.clientY/ratio } };
        e.currentTarget.setPointerCapture(e.pointerId);
        setRemove("");
      }}
      onPointerMove={e => {
        const d = drag.current;
        if (!d || e.pointerId !== d.pointer) return;
        const c = cards.find(card => card.id === d.id);
        if (c) change(c, { x: d.from.x+e.clientX/view.z, y: d.from.y+e.clientY/view.z }, false);
        else move({ ...view, x: d.from.x+e.clientX, y: d.from.y+e.clientY });
      }}
      onLostPointerCapture={finish}>
      {!cards.length && <p>Add a note, or choose Pin view in Preview to save a screenshot here.</p>}
      <div style={{ transformOrigin: "0 0", transform: `translate(${view.x}px,${view.y}px) scale(${view.z})` }}>
        {cards.map(card => <article key={card.id} id={card.id} style={{ left: card.x, top: card.y }}
          tabIndex={0} onKeyDown={e => {
            if (e.target !== e.currentTarget || !e.key.startsWith("Arrow")) return;
            e.preventDefault();
            change(card, { x: card.x+(e.key==="ArrowRight"?12:e.key==="ArrowLeft"?-12:0),
              y: card.y+(e.key==="ArrowDown"?12:e.key==="ArrowUp"?-12:0) });
          }}>
          <header>⠿<input aria-label="Card label" maxLength={90} value={card.name}
            onChange={e => change(card, { name: e.target.value })} />
            <button className="btn btn-sm" onClick={() => {
              if (remove !== card.id) return setRemove(card.id);
              setCards(cards.filter(c => c !== card));
              save({ remove: card.id });
              setRemove("");
            }}>{remove === card.id ? "Confirm delete" : "Delete"}</button>
          </header>
          {card.image && <Photo image={card.image} name={card.name} />}
          <textarea aria-label="Card note" placeholder="Add a note…" maxLength={3000} value={card.note}
            onWheel={e => e.stopPropagation()} onChange={e => change(card, { note: e.target.value })} />
        </article>)}
      </div>
    </div>
    <footer className="hint">Drag cards to arrange · Drag the background to pan · Scroll to zoom · Arrow keys move a focused card</footer>
  </dialog>;
}
