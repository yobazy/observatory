import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useIsPhone } from "../web/phone";
import { MenuSheet } from "../web/Sheet";
import { useExit, type ExitSpec } from "./useExit";
import { edge, step } from "../nebula/menuKeys";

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
  /** Why it can't be picked now, in a few words: shown dimmed with this at
   *  its right. */
  disabled?: string;
  /** More items behind it, opened to its side; its own `run` isn't called. */
  sub?: MenuItem[];
}

type MenuProps = { items: MenuItem[]; x: number; y: number; label: string; onClose: () => void };

/** What opened the menu up now, for one opened from its items. */
let lastOpener: Element | null = null;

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
  prelude: (copy) => {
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

/** How long the pointer rests on another item before an open submenu
 *  gives way: long enough to cross a corner of the list on the way into it. */
const SUB_GRACE_MS = 220;

/** At the pointer, the way macOS menus behave: arrow keys move, Enter picks,
 *  Esc, a click elsewhere, a scroll or losing the window closes it. Kept
 *  inside the window near its edges, and grows from the click. The
 *  highlighted item has the focus, and closing gives it back to what had it
 *  before (the ⋯ that opened it), unless what was picked moved it on.
 *  An item with `sub` opens those beside it: → or Enter goes in, ← or Esc
 *  comes back out. */
function PopoverMenu({
  items,
  x,
  y,
  label,
  onClose,
}: MenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  const [hover, setHover] = useState(() => edge(items, 1));
  // The submenu that's open (its item's index), and the item highlighted in
  // it: null while the keys are still in the list beside it.
  const [open, setOpen] = useState<number | null>(null);
  const [subHover, setSubHover] = useState<number | null>(null);
  const grace = useRef<number | undefined>(undefined);
  useExit(menu, "menu", MENU_EXIT);
  // What had the focus: a menu opened from another menu's item gives it
  // back to what opened that one. Its row (band, list item) stands in if it
  // goes meanwhile.
  const opener = useRef<{ el: Element | null; row: Element | null; under: Element | null } | null>(null);
  if (!opener.current) {
    const el = document.activeElement?.closest(".menu") ? lastOpener : document.activeElement;
    opener.current = { el, row: el?.closest(".band, .river-item, .feed-item, li, section") ?? null, under: document.elementFromPoint(x, y) };
  }

  useLayoutEffect(() => {
    lastOpener = opener.current?.el ?? null;
    return () => {
      window.clearTimeout(grace.current);
      const now = document.activeElement;
      if (now && now !== document.body && !menu.current?.contains(now)) return;
      const { el, row } = opener.current ?? { el: null, row: null };
      const back = el?.isConnected ? el : row?.isConnected ? row.querySelector("button, [tabindex]") : null;
      if (back instanceof HTMLElement) back.focus();
    };
  }, []);

  useEffect(() => {
    const sel = open !== null && subHover !== null ? `[data-sub="${subHover}"]` : `[data-item="${hover}"]`;
    menu.current?.querySelector<HTMLElement>(sel)?.focus();
  }, [hover, open, subHover]);

  useLayoutEffect(() => {
    const el = menu.current;
    if (!el) return;
    // Its laid-out size: it's still growing from the click, so its box on
    // screen is smaller.
    setAt({
      left: Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - el.offsetHeight - 8)),
    });
    el.focus();
  }, [x, y]);

  useEffect(() => {
    const away = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) onClose();
    };
    const close = () => onClose();
    // Only what it was opened over scrolling away: a thread following its
    // agent's reply scrolls by itself all the time.
    const scrolled = (e: Event) => {
      const under = opener.current?.under;
      if (!under?.isConnected || (e.target as Node).contains(under)) onClose();
    };
    window.addEventListener("mousedown", away, true);
    window.addEventListener("contextmenu", away, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", scrolled, true);
    return () => {
      window.removeEventListener("mousedown", away, true);
      window.removeEventListener("contextmenu", away, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", scrolled, true);
    };
  }, [onClose]);

  const sub = open !== null ? (items[open].sub ?? null) : null;
  const inSub = sub !== null && subHover !== null;

  /** Open item `i`'s submenu; `into` puts the highlight on its first item. */
  const openSub = (i: number, into: boolean) => {
    window.clearTimeout(grace.current);
    setHover(i);
    setOpen(i);
    setSubHover(into ? edge(items[i].sub!, 1) : null);
  };
  const closeSub = () => {
    window.clearTimeout(grace.current);
    setOpen(null);
    setSubHover(null);
  };

  const pick = (item: MenuItem, el: Element | null | undefined) => {
    if (item.disabled) return;
    el?.setAttribute("data-picked", "");
    onClose();
    item.run();
  };
  const pickAt = (i: number) => {
    if (items[i].sub) openSub(i, true);
    else pick(items[i], menu.current?.querySelector(`[data-item="${i}"]`));
  };

  const row = (item: MenuItem, i: number, lit: boolean, attr: "data-item" | "data-sub", on: { enter: () => void; click: () => void }) => (
    <button
      role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={item.checked}
      aria-disabled={item.disabled ? true : undefined}
      aria-haspopup={item.sub ? "menu" : undefined}
      aria-expanded={item.sub ? open === i && attr === "data-item" : undefined}
      tabIndex={-1}
      {...{ [attr]: i }}
      className={`menu-item${lit ? " is-hover" : ""}${item.destructive ? " is-destructive" : ""}${item.disabled ? " is-disabled" : ""}`}
      onMouseEnter={on.enter}
      onClick={on.click}
    >
      {item.checked !== undefined && <span className="menu-tick" aria-hidden>{item.checked ? "✓" : ""}</span>}
      {item.label}
      {item.disabled ? (
        <span className="menu-keys menu-why">{item.disabled}</span>
      ) : item.sub ? (
        <span className="menu-keys menu-more" aria-hidden>
          ›
        </span>
      ) : (
        item.keys && <kbd className="menu-keys">{item.keys}</kbd>
      )}
    </button>
  );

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
        const list = inSub ? sub : items;
        const cur = inSub ? subHover : hover;
        const move = (i: number) => (inSub ? setSubHover(i) : (closeSub(), setHover(i)));
        if (e.key === "ArrowDown") move(step(list, cur, 1));
        else if (e.key === "ArrowUp") move(step(list, cur, -1));
        else if (e.key === "Home") move(edge(list, 1));
        else if (e.key === "End") move(edge(list, -1));
        else if (e.key === "ArrowRight") {
          if (inSub || !items[hover].sub) return;
          openSub(hover, true);
        } else if (e.key === "ArrowLeft") {
          if (!inSub) return;
          closeSub();
        } else if (e.key === "Enter" || e.key === " ") {
          if (inSub) pick(sub[subHover], menu.current?.querySelector(`[data-sub="${subHover}"]`));
          else pickAt(hover);
        } else if (e.key === "Escape" && inSub) closeSub();
        else if (e.key === "Escape" || e.key === "Tab") onClose();
        else {
          // An item's own shortcut picks it from the open menu too.
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          const i = list.findIndex((it) => it.keys && !it.disabled && it.keys.toLowerCase() === e.key.toLowerCase());
          if (i < 0) return;
          if (inSub) pick(sub[i], menu.current?.querySelector(`[data-sub="${i}"]`));
          else pickAt(i);
        }
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {items.map((item, i) => (
        <div key={item.label} role="none" className={item.sub ? "menu-parent" : undefined}>
          {item.separated && <div className="menu-rule" role="separator" />}
          {row(item, i, i === hover, "data-item", {
            enter: () => {
              setHover(i);
              window.clearTimeout(grace.current);
              if (item.sub) {
                if (open !== i) grace.current = window.setTimeout(() => openSub(i, false), open === null ? 90 : SUB_GRACE_MS);
                else setSubHover(null);
              } else if (open !== null) grace.current = window.setTimeout(closeSub, SUB_GRACE_MS);
            },
            click: () => (item.sub ? openSub(i, false) : pickAt(i)),
          })}
          {item.sub && open === i && (
            <SubMenu label={item.label} onEnter={() => (window.clearTimeout(grace.current), setHover(i))}>
              {item.sub.map((child, j) => (
                <div key={child.label} role="none">
                  {child.separated && <div className="menu-rule" role="separator" />}
                  {row(child, j, j === subHover, "data-sub", {
                    enter: () => setSubHover(j),
                    click: () => pick(child, menu.current?.querySelector(`[data-sub="${j}"]`)),
                  })}
                </div>
              ))}
            </SubMenu>
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}

/** A submenu: beside its item, on the other side or higher where the window
 *  ends. */
function SubMenu({ label, onEnter, children }: { label: string; onEnter: () => void; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: boolean; top: number } | null>(null);
  useLayoutEffect(() => {
    const box = el.current;
    const item = box?.previousElementSibling;
    const wrap = box?.parentElement?.getBoundingClientRect();
    if (!box || !wrap || !(item instanceof HTMLElement)) return;
    // Level with its item, less the menu's own padding and border.
    const top = item.offsetTop - 5;
    const over = wrap.top + top + box.offsetHeight - (window.innerHeight - 8);
    setPlace({
      left: wrap.right + box.offsetWidth > window.innerWidth - 8 && wrap.left - box.offsetWidth >= 8,
      top: top - Math.max(0, over),
    });
  }, []);
  return (
    <div
      ref={el}
      className={`menu menu-sub${place?.left ? " is-left" : ""}`}
      role="menu"
      aria-label={label}
      style={{ top: place?.top ?? 0, visibility: place ? undefined : "hidden" }}
      onMouseEnter={onEnter}
    >
      {children}
    </div>
  );
}
