// Bottom sheets on the phone (S52): a panel that rises from the bottom over
// a scrim, with a grabber. A tap on the scrim, Esc, Cancel or a swipe down
// closes it. The app's context menus (Menu.tsx) open as one at phone width,
// rows 48px tall, anything destructive in red at the bottom; a thread's ⋯
// (ThreadSheet.tsx) uses one too.
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { MenuItem } from "../components/Menu";
import "./sheet.css";
import { reducedMotion } from "../nebula/reducedMotion";

/** A drag down this far closes the sheet when let go. */
const CLOSE_PX = 80;
/** As long as the slide down in sheet.css. */
const EXIT_MS = 200;

/** Closing with the slide down, then `onClose`. */
function useExit(onClose: () => void): [boolean, () => void] {
  const [leaving, setLeaving] = useState(false);
  const exit = useCallback(() => {
    setLeaving(true);
    setTimeout(onClose, reducedMotion() ? 0 : EXIT_MS);
  }, [onClose]);
  return [leaving, exit];
}

export function Sheet({
  label,
  title,
  focus,
  onClose,
  children,
}: {
  label: string;
  /** A line over the rows: what the sheet acts on. */
  title?: ReactNode;
  /** What takes the focus when it opens (a search field), else the sheet. */
  focus?: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const [leaving, exit] = useExit(onClose);
  const panel = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState(0);

  useEffect(() => {
    (focus?.current ?? panel.current)?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      exit();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [exit, focus]);

  // A swipe down from the grabber, or from the rows when they're scrolled
  // to the top, pulls the sheet down with the finger.
  const from = useRef<number | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const body = panel.current?.querySelector(".sheet-body");
    from.current = !body || body.scrollTop <= 0 ? e.touches[0].clientY : null;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (from.current === null) return;
    setDrag(Math.max(0, e.touches[0].clientY - from.current));
  };
  const onTouchEnd = () => {
    if (from.current === null) return;
    from.current = null;
    if (drag > CLOSE_PX) exit();
    setDrag(0);
  };

  return createPortal(
    <div className={`sheet-scrim${leaving ? " is-leaving" : ""}`} onClick={(e) => e.target === e.currentTarget && exit()}>
      <div
        ref={panel}
        className={`sheet${drag ? " is-dragged" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        style={drag ? { translate: `0 ${drag}px` } : undefined}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <div className="sheet-grabber" aria-hidden />
        {title && <div className="sheet-title">{title}</div>}
        <div className="sheet-body">{children(exit)}</div>
        <button type="button" className="sheet-cancel" onClick={exit}>
          Cancel
        </button>
      </div>
    </div>,
    document.body,
  );
}

/** One row of a sheet: big enough for a thumb. */
export function SheetRow({
  onPick,
  destructive,
  checked,
  detail,
  sub,
  chevron,
  disabled,
  children,
}: {
  onPick: () => void;
  /** A quieter line under the label. */
  sub?: string;
  destructive?: boolean;
  checked?: boolean;
  /** A second, quieter part at the right. */
  detail?: ReactNode;
  /** Opens more rows, rather than doing something. */
  chevron?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={checked}
      className={`sheet-row${destructive ? " is-destructive" : ""}`}
      disabled={disabled}
      onClick={onPick}
    >
      {checked !== undefined && (
        <span className="sheet-tick" aria-hidden>
          {checked ? "✓" : ""}
        </span>
      )}
      {sub ? (
        <span className="sheet-row-label">
          {children}
          <span className="sheet-row-sub">{sub}</span>
        </span>
      ) : (
        <span className="sheet-row-label">{children}</span>
      )}
      {detail !== undefined && <span className="sheet-row-detail">{detail}</span>}
      {chevron && (
        <svg className="sheet-chevron" width="8" height="14" viewBox="0 0 8 14" aria-hidden>
          <path d="m1.5 1.5 5 5.5-5 5.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  );
}

/** A context menu's items as a sheet: the menu's own order, with the
 *  destructive ones moved to a group of their own at the bottom. An item
 *  with a submenu is one row that steps into its items, under a way back
 *  (as ThreadSheet's Quick commands do), so the sheet stays one screen. */
export function MenuSheet({ items, label, onClose }: { items: MenuItem[]; label: string; onClose: () => void }) {
  const [inside, setInside] = useState<MenuItem | null>(null);
  const rows = useRef<HTMLDivElement>(null);
  // Stepping in or back swaps every row: the first one takes the focus the
  // tapped row had.
  const stepped = useRef(false);
  useEffect(() => {
    if (stepped.current) rows.current?.querySelector<HTMLElement>(".sheet-row")?.focus();
  }, [inside]);
  const step = (to: MenuItem | null) => {
    stepped.current = true;
    setInside(to);
  };
  const shown = inside?.sub ?? items;
  const plain = shown.filter((i) => !i.destructive);
  const risky = shown.filter((i) => i.destructive);
  const row = (item: MenuItem, i: number) => (
    <div key={`${i} ${item.label}`} role="none">
      {item.separated && i > 0 && <div className="sheet-rule" role="separator" />}
      <SheetRow
        destructive={item.destructive}
        checked={item.checked}
        chevron={!!item.sub}
        disabled={!!item.disabled}
        detail={item.disabled}
        onPick={() => {
          if (item.sub) return step(item);
          // A pick closes at once: what it opens comes up in its place.
          onClose();
          item.run();
        }}
      >
        {item.label}
      </SheetRow>
    </div>
  );
  // "agent-4 actions" reads as just its name over the rows.
  const title = label.replace(/ actions$/, "");
  return (
    <Sheet label={label} title={inside ? `${title} · ${inside.label}` : title} onClose={onClose}>
      {() => (
        <div ref={rows} role="menu" aria-label={inside ? inside.label : label}>
          {inside && (
            <div className="sheet-group">
              <SheetRow onPick={() => step(null)}>‹ Back</SheetRow>
            </div>
          )}
          {plain.length > 0 && <div className="sheet-group">{plain.map(row)}</div>}
          {risky.length > 0 && <div className="sheet-group">{risky.map(row)}</div>}
        </div>
      )}
    </Sheet>
  );
}
