// What a paste does in the reply box. A picture or a file is attached
// (attach.ts); the rest is about text. Characters you can't see come out of
// it first (hiddenChars.ts), with a note saying what went. A long one is
// saved as a file (pastes.ts, pastes.rs) and shows as a chip over the box,
// which opens to show the text; the reply carries its path. On the phone
// the file is saved on the machine the page is served from, the same way.
import { useEffect, useRef, useState, type ClipboardEvent, type RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { pasteFiles } from "../../nebula/attach";
import { isPreview } from "../../nebula/client";
import { addRemoved, hiddenNote, stripHidden, type Stripped } from "../../nebula/hiddenChars";
import { MISSING, goesToFile, keepPastes, lineCount, onPastes, pasteLabel, pastesFor, type Paste } from "../../nebula/pastes";
import { flash } from "../../nebula/store";
import { mockPastes as mockFiles } from "../../nebula/mockPastes";
import type { Draft } from "./useDraft";

/** A paste's text while it saves, by chip: its preview, before there's a
 *  file. Kept here rather than in a box, which may close meanwhile. */
const texts = new Map<string, string>();

/** How much of a paste its preview shows. */
const PREVIEW_BYTES = 200_000;


function save(thread: string, text: string): Promise<string> {
  if (!isPreview()) return invoke<string>("paste_save", { thread, text });
  const path = `/tmp/observatory-pastes/${thread}/paste-${Date.now()}.txt`;
  mockFiles.set(path, text);
  return Promise.resolve(path);
}

/** `thread` says whose paste it is: it's read on the machine that thread
 *  runs on, where it was saved (remoteRoute.ts). */
export function readPaste(thread: string, path: string, max: number): Promise<string | null> {
  if (isPreview()) return Promise.resolve(mockFiles.has(path) ? mockFiles.get(path)!.slice(0, max) : null);
  return invoke<string | null>("paste_read", { thread, path, max });
}

export interface PasteBox {
  list: Paste[];
  onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
  remove: (id: string) => void;
  /** Take the chips off (sent), giving back what they were. */
  take: () => Paste[];
  put: (list: Paste[]) => void;
  /** Whether every chip's file is still there; a gone one is marked. */
  checking: boolean;
  check: () => Promise<boolean>;
  /** The paste whose text is open over the box, while it is. */
  peek: { id: string; text: string | null } | null;
  togglePeek: (id: string) => void;
  closePeek: () => void;
  /** What came out as hidden characters, said once, until the box empties. */
  note: string | null;
  dismissNote: () => void;
  /** Note what came out of a quote. */
  noteRemoved: (removed: Stripped["removed"]) => void;
}

export function usePasteBox(agentId: string, d: Draft, box: RefObject<HTMLTextAreaElement | null>): PasteBox {
  const [checking, setChecking] = useState(false);
  const [list, setList] = useState<Paste[]>(() => pastesFor(agentId));
  const now = useRef(list);
  now.current = list;
  const set = (next: Paste[]) => {
    now.current = next;
    keepPastes(agentId, next);
    setList(next);
  };
  // Another box for this thread (the Read view remounts) finished a save.
  useEffect(
    () =>
      onPastes((id) => {
        if (id !== agentId || pastesFor(id) === now.current) return;
        now.current = pastesFor(id);
        setList(now.current);
      }),
    [agentId],
  );
  const [removed, setRemoved] = useState<Stripped["removed"]>({});
  const [peek, setPeek] = useState<PasteBox["peek"]>(null);
  useEffect(() => {
    if (peek && !list.some((p) => p.id === peek.id)) setPeek(null);
  }, [list, peek]);
  const noteRemoved = (r: Stripped["removed"]) => setRemoved((was) => addRemoved(was, r));
  // The note goes once the box has emptied (sent or cleared).
  const had = useRef(!!d.draft);
  useEffect(() => {
    if (had.current && !d.draft && !list.length) setRemoved({});
    had.current = !!d.draft || list.length > 0;
  }, [d.draft, list.length]);
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (pasteFiles(e.nativeEvent, agentId)) return;
    const raw = e.clipboardData.getData("text/plain");
    if (!raw) return;
    const el = e.currentTarget;
    const { text, removed: went } = stripHidden(raw, el.value);
    noteRemoved(went);
    if (goesToFile(text)) {
      e.preventDefault();
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      texts.set(id, text);
      set([...now.current, { id, path: null, lines: lineCount(text), chars: text.length }]);
      // Through the thread's chips, not this box's: it may be gone by then.
      save(agentId, text).then(
        (path) => {
          texts.delete(id);
          const was = pastesFor(agentId);
          // Removed while it saved: it stays out.
          if (was.some((p) => p.id === id)) keepPastes(agentId, was.map((p) => (p.id === id ? { ...p, path } : p)));
        },
        (err) => {
          texts.delete(id);
          keepPastes(agentId, pastesFor(agentId).filter((p) => p.id !== id));
          flash(`Couldn't save the paste: ${err instanceof Error ? err.message : String(err)}`, 6000);
        },
      );
      return;
    }
    if (text === raw) return;
    // The cleaned text in place of what was selected, as a paste would.
    e.preventDefault();
    const from = el.selectionStart;
    const next = el.value.slice(0, from) + text + el.value.slice(el.selectionEnd);
    d.type(next, from + text.length);
    requestAnimationFrame(() => box.current?.setSelectionRange(from + text.length, from + text.length));
  };
  return {
    list,
    onPaste,
    remove: (id) => set(now.current.filter((p) => p.id !== id)),
    take: () => {
      const was = now.current;
      if (was.length) set([]);
      return was;
    },
    put: (back) => set([...back, ...now.current.filter((p) => !back.some((b) => b.id === p.id))]),
    checking,
    check: async () => {
      setChecking(true);
      const gone = new Set<string>();
      await Promise.all(
        now.current.map(async (p) => {
          if (!p.path || p.missing) return;
          const got = await readPaste(agentId, p.path, 0).catch(() => null);
          if (got === null) gone.add(p.id);
        }),
      );
      setChecking(false);
      if (gone.size) set(now.current.map((p) => (gone.has(p.id) ? { ...p, missing: true } : p)));
      return !gone.size && !now.current.some((p) => p.missing);
    },
    peek,
    togglePeek: (id) => {
      if (peek?.id === id) return setPeek(null);
      setPeek({ id, text: null });
      const show = (text: string | null) => setPeek((s) => (s?.id === id ? { id, text } : s));
      const p = now.current.find((x) => x.id === id);
      if (!p) return;
      if (texts.has(id)) return show(texts.get(id)!);
      if (!p.path || p.missing) return show(null);
      void readPaste(agentId, p.path, PREVIEW_BYTES)
        .catch(() => null)
        .then((got) => {
          if (got === null) set(now.current.map((x) => (x.id === id ? { ...x, missing: true } : x)));
          show(got);
        });
    },
    closePeek: () => setPeek(null),
    note: hiddenNote(removed),
    dismissNote: () => setRemoved({}),
    noteRemoved,
  };
}

/** The pastes a reply carries, as chips over its box; one opens to show
 *  its text, × takes it out. */
export function PasteChips({ box, onFocusBox }: { box: PasteBox; onFocusBox: () => void }) {
  const shown = box.peek;
  if (!box.list.length && !box.note) return null;
  return (
    <>
      {box.note && (
        <p className="rd-hidden-note" role="status">
          <span>{box.note}</span>
          <button className="link-btn" onClick={box.dismissNote} aria-label="Dismiss">
            ×
          </button>
        </p>
      )}
      {box.list.map((p) => (
        <span key={p.id} className={`rd-picked rd-paste${p.missing ? " is-missing" : ""}${p.path ? "" : " is-saving"}`} title={p.missing ? MISSING : "Show the text"}>
          <button
            className="rd-paste-open"
            onClick={() => box.togglePeek(p.id)}
            aria-expanded={shown?.id === p.id}
          >
            <span aria-hidden className="rd-paste-icon">
              ¶
            </span>
            {p.missing ? MISSING : pasteLabel(p)}
          </button>
          <button
            className="link-btn"
            onClick={() => {
              box.remove(p.id);
              onFocusBox();
            }}
            aria-label="Take the paste out of the reply"
          >
            ×
          </button>
        </span>
      ))}
      {shown && (
        <div className="rd-paste-peek" role="dialog" aria-label="Pasted text">
          <div className="rd-paste-peek-head">
            <span>{pasteLabel(box.list.find((p) => p.id === shown.id) ?? { id: "", path: "", lines: 0, chars: 0 })}</span>
            <button className="link-btn" onClick={box.closePeek} aria-label="Close the pasted text">
              ×
            </button>
          </div>
          <pre>{shown.text ?? (box.list.find((p) => p.id === shown.id)?.missing ? MISSING : "Reading…")}</pre>
        </div>
      )}
    </>
  );
}
