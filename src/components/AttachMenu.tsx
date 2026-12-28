// + beside a reply box (ReaderAttach.tsx), New task's or Home's: files, a
// folder or a piece of the screen to go with what you're writing, and in a
// reply the box's own pickers, for those who don't know their keys. ⇧⌘U in
// the box opens the file picker. In a task's box a paste of files is taken
// here too; a reply's goes through its own (reader/Pastes.tsx).
import { useEffect, useRef, useState } from "react";
import { pasteFiles, pickFiles, takeScreenshot } from "../nebula/attach";
import { IS_WEB } from "../nebula/client";
import { useStore } from "../nebula/store";
import { ContextMenu, type MenuItem } from "./Menu";
import "./attachMenu.css";

const IS_MAC = /Mac/.test(navigator.userAgent);

/** The box this + is for: the one beside it. */
const boxBy = (el: Element | null) => el?.closest("form, .rd-compose")?.querySelector("textarea") ?? null;

/** Types `mark` at the end of `box`, which opens its picker. */
function start(box: HTMLTextAreaElement | null, mark: string) {
  if (!box) return;
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
  document.execCommand("insertText", false, box.value && !/\s$/.test(box.value) ? ` ${mark}` : mark);
}

/** `agent` is whose reply it's for; null for a task. */
export function AttachMenu({ agent, disabled }: { agent: string | null; disabled?: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<DOMRect | null>(null);
  // As Part does: the press that closes the menu mustn't open it again.
  const closed = useRef(0);
  const shut = useRef(false);
  const elsewhere = useStore((s) => (agent ? s.machineOf[agent] : undefined));

  useEffect(() => {
    const mine = (e: Event) => !button.current?.disabled && !!e.target && e.target === boxBy(button.current);
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyU" || !e.metaKey || !e.shiftKey || e.altKey || e.ctrlKey || e.repeat || !mine(e)) return;
      e.preventDefault();
      e.stopPropagation();
      void pickFiles(agent);
    };
    const onPaste = (e: ClipboardEvent) => void (!agent && mine(e) && pasteFiles(e, null));
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("paste", onPaste);
    };
  }, [agent]);

  const items: MenuItem[] = [
    { label: "Add files or photos…", keys: "⇧⌘U", run: () => void pickFiles(agent) },
    { label: "Add a folder…", disabled: elsewhere ? `not to ${elsewhere}` : undefined, run: () => void pickFiles(agent, true) },
    ...(IS_MAC ? [{ label: "Take a screenshot", hint: "Drag over it, or Space for a window", run: () => void takeScreenshot(agent) }] : []),
    ...(agent
      ? [
          { label: "Mention a project file", keys: "@", separated: true, run: () => start(boxBy(button.current), "@") },
          { label: "Commands and skills", keys: "/", disabled: boxBy(button.current)?.value ? "only in an empty box" : undefined, run: () => start(boxBy(button.current), "/") },
        ]
      : []),
  ];
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`attach-plus${at ? " is-open" : ""}`}
        aria-label="Attach"
        aria-haspopup="menu"
        aria-expanded={!!at}
        title="Attach files, a folder or a screenshot. You can drop or paste them too."
        disabled={disabled}
        onMouseDown={() => (shut.current = performance.now() - closed.current < 80)}
        onClick={(e) => {
          // A page has only its file picker to offer.
          if (IS_WEB) void pickFiles(agent);
          else if (!shut.current) setAt(e.currentTarget.getBoundingClientRect());
          shut.current = false;
        }}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
        </svg>
      </button>
      {at && (
        <ContextMenu
          items={items}
          x={at.left}
          y={at.top - 4}
          label="Attach"
          onClose={() => {
            closed.current = performance.now();
            setAt(null);
          }}
        />
      )}
    </>
  );
}
