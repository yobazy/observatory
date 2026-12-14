import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useIsPhone } from "../web/phone";
import { MenuSheet } from "../web/Sheet";
import { useExit, type ExitSpec } from "./useExit";

export interface MenuItem {
  label: string;
  run: () => void;
  /** Deletes or closes something: shown in the warning color, last. */
  destructive?: boolean;
  /** A rule above this item, between groups. */
  separated?: boolean;
  /** Its shortcut where the menu was opened, shown at the right. */
  keys?: string;
  /** A checkbox item: shown with a tick when on. */
  checked?: boolean;
}

type MenuProps = { items: MenuItem[]; x: number; y: number; label: string; onClose: () => void };

/** A context menu: at the pointer, or on a phone a sheet from the bottom
 *  (web/Sheet.tsx). */
export function ContextMenu(p: MenuProps) {
  return useIsPhone() ? <MenuSheet items={p.items} label={p.label} onClose={p.onClose} /> : <PopoverMenu {...p} />;
}

/** A menu's exit: the item picked blinks once, then the menu fades
 *  (useExit.ts). Opened again at the same spot as it fades, it comes back
 *  from where it had got to. */
export const MENU_EXIT: ExitSpec = {
  parts: [{ to: { opacity: 0 } }],
  before: (copy) => {
    const item = copy.querySelector<HTMLElement>("[data-picked]");
    if (!item) return 0;
    for (const other of copy.querySelectorAll(".is-hover")) other.classList.remove("is-hover");
    item.classList.add("is-hover");
    // Its highlight off for a beat and back on, as a Mac menu does.
    item.animate({ backgroundColor: ["transparent", "transparent"], color: ["inherit", "inherit"] }, { duration: BLINK_MS / 2 });
    return BLINK_MS;
  },
};
const BLINK_MS = 80;

/** Marks the item `menu` is about to close on, for its exit's blink. */
export function markPicked(menu: HTMLElement | null, i: number) {
  menu?.querySelectorAll<HTMLElement>(".menu-item")[i]?.setAttribute("data-picked", "");
}

/** At the pointer, the way macOS menus behave: arrow keys move, Enter picks,
 *  Esc, a click elsewhere, a scroll or losing the window closes it. Kept
 *  inside the window near its edges, and grows from the click. */
function PopoverMenu({
  items,
  x,
  y,
  label,
  onClose,
}: MenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  const [hover, setHover] = useState(0);
  useExit(menu, "menu", MENU_EXIT);

  useLayoutEffect(() => {
    const el = menu.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setAt({
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
    el.focus();
  }, [x, y]);

  useEffect(() => {
    const away = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) onClose();
    };
    const close = () => onClose();
    window.addEventListener("mousedown", away, true);
    window.addEventListener("contextmenu", away, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("mousedown", away, true);
      window.removeEventListener("contextmenu", away, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", close, true);
    };
  }, [onClose]);

  const pick = (i: number) => {
    markPicked(menu.current, i);
    onClose();
    items[i].run();
  };

  // On the body, like a dialog's scrim, so the sidebar can't crop it.
  return createPortal(
    <div
      ref={menu}
      className="menu"
      role="menu"
      aria-label={label}
      tabIndex={-1}
      style={{ left: at.left, top: at.top, transformOrigin: `${x - at.left}px ${y - at.top}px` }}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown") setHover((h) => (h + 1) % items.length);
        else if (e.key === "ArrowUp") setHover((h) => (h - 1 + items.length) % items.length);
        else if (e.key === "Home") setHover(0);
        else if (e.key === "End") setHover(items.length - 1);
        else if (e.key === "Enter" || e.key === " ") pick(hover);
        else if (e.key === "Escape" || e.key === "Tab") onClose();
        else {
          // An item's own shortcut picks it from the open menu too.
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          const i = items.findIndex((it) => it.keys && it.keys.toLowerCase() === e.key.toLowerCase());
          if (i < 0) return;
          pick(i);
        }
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {items.map((item, i) => (
        <div key={item.label} role="none">
          {item.separated && <div className="menu-rule" role="separator" />}
          <button
            role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
            aria-checked={item.checked}
            tabIndex={-1}
            className={`menu-item${i === hover ? " is-hover" : ""}${item.destructive ? " is-destructive" : ""}`}
            onMouseEnter={() => setHover(i)}
            onClick={() => pick(i)}
          >
            {item.checked !== undefined && <span className="menu-tick" aria-hidden>{item.checked ? "✓" : ""}</span>}
            {item.label}
            {item.keys && <kbd className="menu-keys">{item.keys}</kbd>}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
