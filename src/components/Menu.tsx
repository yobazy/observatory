import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useIsPhone } from "../web/phone";
import { MenuSheet } from "../web/Sheet";
import { useExit, type ExitSpec } from "./useExit";
import { edge, headingInto, menuTop, PICK_WAIT_MS, recall, step, subStart, subTop, typedKey, type Typed } from "../nebula/menuKeys";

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
  /** With `checked`: one of a set where picking it unticks the others. The
   *  menu opens on the one that's on (New task's run line). */
  radio?: boolean;
  /** Why it can't be picked now, in a few words: shown dimmed with this at
   *  its right. */
  disabled?: string;
  /** More items behind it, opened to its side; its own `run` isn't called. */
  sub?: MenuItem[];
  /** What picking it means, in a fainter line under its label. */
  hint?: string;
}

type MenuProps = {
  items: MenuItem[];
  x: number;
  y: number;
  label: string;
  onClose: () => void;
  /** What it was opened on (a row): ringed while the menu is up, so it's
   *  plain what the items act on. */
  anchor?: Element | null;
  /** Over a marked moment's card, which is over everything else. */
  over?: boolean;
  /** Where it ends when it opens upward, for one opened from a button: over
   *  the button, not on it. */
  above?: number;
};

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

/** The open submenu, apart from the copy of one that's leaving (useExit). */
const SUB = ".menu-sub:not([data-ghost])";
/** A submenu fades out as the menu does. When the whole menu goes, its copy
 *  takes the submenu with it. */
const SUB_EXIT: ExitSpec = { parts: [{ to: { opacity: 0 } }] };

const ticked = (items: MenuItem[]) => items.some((it) => it.checked !== undefined);

/** How long the pointer rests on another item before an open submenu
 *  gives way: long enough to cross a corner of the list on the way into it. */
const SUB_GRACE_MS = 220;
/** A beat before a submenu opens under the pointer, so one passing down the
 *  list opens nothing. */
const SUB_OPEN_MS = 90;

/** At the pointer, the way macOS menus behave: arrow keys move, Enter picks,
 *  Esc, a click elsewhere, a scroll or losing the window closes it. Kept
 *  inside the window near its edges (taller than the window, its items
 *  scroll), and grows from the click. The
 *  highlighted item has the focus, and closing gives it back to what had it
 *  before (the ⋯ that opened it), unless what was picked moved it on.
 *  An item with `sub` opens those beside it: → or Enter goes in, ← or Esc
 *  comes back out, one level at a time. Typing: typedKey in menuKeys.ts. */
function PopoverMenu({
  items,
  x,
  y,
  label,
  onClose,
  anchor,
  over,
  above,
}: MenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  // Opened under the pointer (no room below or above it), it takes no click
  // and opens no submenu until the pointer has moved: a second click of a
  // double right-click would land on whatever came up beneath it.
  const armed = useRef(true);
  const typed = useRef<Typed | null>(null);
  // A shortcut's letter waiting to see whether it starts a word (typedKey).
  const waiting = useRef<number | undefined>(undefined);
  // Where the pointer has just been, oldest first (recall in menuKeys.ts).
  const trail = useRef<{ x: number; y: number; t: number }[]>([]);
  // The item the pointer is crossing on its way into the open submenu, and
  // what resting on it does.
  const crossing = useRef<(() => void) | null>(null);
  const [hover, setHover] = useState(() => subStart(items));
  // The submenu that's open (its item's index), and the item highlighted in
  // it: null while the keys are still in the list beside it.
  const [open, setOpen] = useState<number | null>(null);
  const [subHover, setSubHover] = useState<number | null>(null);
  // How far the items are scrolled, for the submenu beside one of them.
  const [scrollTop, setScrollTop] = useState(0);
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
      window.clearTimeout(waiting.current);
      const now = document.activeElement;
      if (now && now !== document.body && !menu.current?.contains(now)) return;
      const { el, row } = opener.current ?? { el: null, row: null };
      const back = el?.isConnected ? el : row?.isConnected ? row.querySelector("button, [tabindex]") : null;
      if (back instanceof HTMLElement) back.focus();
    };
  }, []);

  /** The open submenu's item `j`; not one in a submenu on its way out. */
  const subEl = (j: number) => menu.current?.querySelector<HTMLElement>(`${SUB} [data-sub="${j}"]`);

  useLayoutEffect(() => {
    if (!anchor) return;
    anchor.setAttribute("data-menu-open", "");
    return () => anchor.removeAttribute("data-menu-open");
  }, [anchor]);

  useEffect(() => {
    const el = open !== null && subHover !== null ? subEl(subHover) : menu.current?.querySelector<HTMLElement>(`[data-item="${hover}"]`);
    el?.focus();
  }, [hover, open, subHover]);

  useLayoutEffect(() => {
    const el = menu.current;
    if (!el) return;
    // Its laid-out size: it's still growing from the click, so its box on
    // screen is smaller.
    const place = menuTop(y, el.offsetHeight, window.innerHeight);
    const { under } = place;
    const over = above === undefined ? 0 : above - el.offsetHeight;
    const top = !under && place.top < y && over >= 8 ? over : place.top;
    armed.current = !under;
    setAt({ left: Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8)), top });
    el.focus();
  }, [x, y, above]);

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

  const sub = open !== null ? (items[open]?.sub ?? null) : null;
  const inSub = sub !== null && subHover !== null;

  /** Open item `i`'s submenu; `into` puts the highlight in it, on the
   *  ticked choice or else its first item. */
  const openSub = (i: number, into: boolean) => {
    window.clearTimeout(grace.current);
    setHover(i);
    setOpen(i);
    setSubHover(into ? subStart(items[i].sub!) : null);
  };
  const closeSub = () => {
    window.clearTimeout(grace.current);
    setOpen(null);
    setSubHover(null);
  };

  const pick = (item: MenuItem | undefined, el: Element | null | undefined) => {
    if (!item || item.disabled || !armed.current) return;
    el?.setAttribute("data-picked", "");
    onClose();
    item.run();
  };
  const pickAt = (i: number) => {
    if (items[i].sub) openSub(i, true);
    else pick(items[i], menu.current?.querySelector(`[data-item="${i}"]`));
  };

  /** Which side the open submenu is on. */
  const subSide = () => (menu.current?.querySelector(`${SUB}.is-left`) ? -1 : 1);

  const row = (item: MenuItem, i: number, lit: boolean, attr: "data-item" | "data-sub", on: { enter: (e: React.MouseEvent) => void; click: () => void }, ticks: boolean) => (
    <button
      role={item.checked === undefined ? "menuitem" : item.radio ? "menuitemradio" : "menuitemcheckbox"}
      aria-checked={item.checked}
      aria-disabled={item.disabled ? true : undefined}
      aria-haspopup={item.sub ? "menu" : undefined}
      aria-expanded={item.sub ? open === i && attr === "data-item" : undefined}
      tabIndex={-1}
      {...{ [attr]: i }}
      className={`menu-item${lit ? " is-hover" : ""}${item.destructive ? " is-destructive" : ""}${item.disabled ? " is-disabled" : ""}`}
      onMouseEnter={(e) => (window.clearTimeout(waiting.current), on.enter(e))}
      onClick={on.click}
    >
      {/* Where any item can be ticked, every label starts after the tick's place. */}
      {ticks && <span className="menu-tick" aria-hidden>{item.checked ? "✓" : ""}</span>}
      {item.label}
      {item.disabled ? (
        <span className="menu-keys menu-why">{item.disabled}</span>
      ) : item.sub ? (
        <svg className="menu-more" width="6" height="10" viewBox="0 0 6 10" aria-hidden>
          <path d="M1 1l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        item.keys && <kbd className="menu-keys">{item.keys}</kbd>
      )}
      {item.hint && <span className="menu-hint">{item.hint}</span>}
    </button>
  );

  // On the body, like a dialog's scrim, so the sidebar can't crop it.
  return createPortal(
    <div
      ref={menu}
      className={`menu menu-pop${over ? " is-over" : ""}`}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      style={{ left: at.left, top: at.top, transformOrigin: `${x - at.left}px ${y - at.top}px` }}
      onMouseMove={(e) => {
        if (!armed.current && Math.hypot(e.clientX - x, e.clientY - y) > 4) {
          armed.current = true;
          // What it came up under the pointer on opens now, if it has more.
          const on = Number((e.target as Element).closest?.("[data-item]")?.getAttribute("data-item") ?? -1);
          if (open === null && items[on]?.sub) {
            window.clearTimeout(grace.current);
            grace.current = window.setTimeout(() => openSub(on, false), SUB_OPEN_MS);
          }
        }
        const t = e.timeStamp;
        const now = { x: e.clientX, y: e.clientY, t };
        // Still on its way across: the wait starts over, so only resting
        // on the item it's crossing gives the submenu up.
        if (crossing.current && headingInto(recall(trail.current, t) ?? now, now, subSide())) {
          window.clearTimeout(grace.current);
          grace.current = window.setTimeout(crossing.current, SUB_GRACE_MS);
        }
        trail.current = [...trail.current.filter((p) => t - p.t < 300), now];
      }}
      // A click or a turn of the wheel is a change of mind about a letter
      // still waiting to pick.
      onMouseDown={() => window.clearTimeout(waiting.current)}
      onWheel={() => window.clearTimeout(waiting.current)}
      onMouseLeave={() => {
        window.clearTimeout(grace.current);
        crossing.current = null;
      }}
      onKeyDown={(e) => {
        // A modifier going down on its way to something isn't a key yet.
        if (!["Shift", "Meta", "Control", "Alt"].includes(e.key)) window.clearTimeout(waiting.current);
        const list = inSub ? sub : items;
        const cur = inSub ? subHover : hover;
        const move = (i: number) => (inSub ? setSubHover(i) : (closeSub(), setHover(i)));
        if (e.key === "ArrowDown") move(step(list, cur, 1));
        else if (e.key === "ArrowUp") move(step(list, cur, -1));
        else if (e.key === "Home") move(edge(list, 1));
        else if (e.key === "End") move(edge(list, -1));
        else if (e.key === "ArrowRight") {
          if (inSub || !items[hover]?.sub) return;
          openSub(hover, true);
        } else if (e.key === "ArrowLeft") {
          if (open === null) return;
          closeSub();
        } else if (e.key === "Enter" || e.key === " ") {
          armed.current = true;
          if (inSub) pick(sub[subHover], subEl(subHover));
          else if (items[hover]) pickAt(hover);
        }
        // One level at a time: a submenu open under the pointer, nothing lit
        // in it yet, is a level too.
        else if (e.key === "Escape" && open !== null) closeSub();
        else if (e.key === "Escape" || e.key === "Tab") onClose();
        else {
          if (e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1) return;
          // An item's own shortcut picks it from the open menu too; any
          // other letter goes to the item that starts with what's typed.
          const to = typedKey(list, cur, typed.current, e.key, e.timeStamp);
          const take = (i: number) => {
            armed.current = true;
            if (inSub) pick(sub[i], subEl(i));
            else pickAt(i);
          };
          if ("pick" in to) take(to.pick);
          else {
            typed.current = to.typed;
            move(to.hover);
            if (to.wait) waiting.current = window.setTimeout(() => take(to.hover), PICK_WAIT_MS);
          }
        }
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="menu-scroll" role="none" onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        {items.map((item, i) => (
          // By place too: two items can say the same (a thread's messages).
          <div key={`${i} ${item.label}`} role="none">
            {item.separated && <div className="menu-rule" role="separator" />}
            {row(item, i, i === hover, "data-item", {
              enter: (e) => {
                window.clearTimeout(grace.current);
                crossing.current = null;
                if (open === i) return (setHover(i), setSubHover(null));
                const land = () => {
                  crossing.current = null;
                  setHover(i);
                  if (item.sub) openSub(i, false);
                  else closeSub();
                };
                if (open === null) {
                  setHover(i);
                  if (item.sub) grace.current = window.setTimeout(() => armed.current && openSub(i, false), SUB_OPEN_MS);
                } else if (headingInto(recall(trail.current, e.timeStamp) ?? { x, y }, { x: e.clientX, y: e.clientY }, subSide())) {
                  // On its way into the open submenu across this item: that
                  // one stays, and stays lit, unless the pointer rests here.
                  crossing.current = land;
                  grace.current = window.setTimeout(land, SUB_GRACE_MS);
                } else land();
              },
              click: () => (item.sub ? armed.current && openSub(i, false) : pickAt(i)),
            }, ticked(items))}
          </div>
        ))}
      </div>
      {/* Beside the items, not among them: what scrolls them would crop it. */}
      {sub && open !== null && (
        <SubMenu key={open} label={items[open].label} of={open} scrollTop={scrollTop} onEnter={() => (window.clearTimeout(grace.current), (crossing.current = null), setHover(open))}>
          {sub.map((child, j) => (
            <div key={child.label} role="none">
              {child.separated && <div className="menu-rule" role="separator" />}
              {row(child, j, j === subHover, "data-sub", {
                enter: () => !child.disabled && setSubHover(j),
                click: () => pick(child, subEl(j)),
              }, ticked(sub))}
            </div>
          ))}
        </SubMenu>
      )}
    </div>,
    document.body,
  );
}

/** A submenu: beside item `of` of the menu it's in, on the other side or
 *  higher where the window ends; taller than the window, it scrolls. */
function SubMenu({ label, of, scrollTop, onEnter, children }: { label: string; of: number; scrollTop: number; onEnter: () => void; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: boolean; top: number } | null>(null);
  useExit(el, `menu-sub:${label}`, SUB_EXIT);
  useLayoutEffect(() => {
    const box = el.current;
    const root = box?.parentElement;
    const item = root?.querySelector(`:scope > .menu-scroll [data-item="${of}"]`);
    if (!box || !root || !(item instanceof HTMLElement)) return;
    // Laid-out sizes, as the menu's own place is worked out: it may still be
    // growing from the click. Level with its item, less the padding and border.
    // `scrollTop` says when the items moved; how far is read off them now.
    let y = -(root.querySelector(":scope > .menu-scroll")?.scrollTop ?? 0);
    for (let n: HTMLElement | null = item; n && n !== root; n = n.offsetParent as HTMLElement | null) y += n.offsetTop;
    setPlace({
      left: root.offsetLeft + root.offsetWidth + box.offsetWidth > window.innerWidth - 8 && root.offsetLeft - box.offsetWidth >= 8,
      top: subTop(y, 5, box.offsetHeight, root.offsetTop + root.clientTop, window.innerHeight),
    });
  }, [of, scrollTop]);
  return (
    <div
      ref={el}
      className={`menu menu-sub${place?.left ? " is-left" : ""}`}
      role="menu"
      aria-label={label}
      // Not yet placed, it's unseen but can already take the focus.
      style={{ top: place?.top ?? 0, opacity: place ? undefined : 0 }}
      onMouseEnter={onEnter}
    >
      {children}
    </div>
  );
}
